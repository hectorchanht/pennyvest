// The model lists come live from the providers (conv-697): what a provider adds
// or removes shows without a code change, a failed list shows the provider's own
// words, and no listed model gets past the daily Workers AI limit. Only the HTTP
// answers, the AI binding and the database are faked.

import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { DEFAULT_FREE_MODELS, DEFAULT_WORKERS_AI_MODEL, type SiteModelList } from '@/lib/ai/models';
import { createFakeAppDb, type FakeAppDb } from './fake-app-sql';
import { catalog, cfModel, isListUrl, orModel } from './fake-model-lists';
import { freshModules, undoFakes } from './fresh';

vi.mock('server-only', () => ({}));
const h = vi.hoisted(() => ({ sql: null as unknown, aiRun: null as unknown }));
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: async () => ({ env: { AI: { run: h.aiRun } } }) }));
vi.mock('@/lib/db', () => ({ get sql() { return h.sql; } }));

const SITE_KEY = 'site-key-000';
const CF = DEFAULT_WORKERS_AI_MODEL;
const T0 = Date.parse('2026-03-03T15:00:00Z');
const BUDGET = 'budget:workers-ai:2026-03-03';

let db: FakeAppDb;
let openrouter: () => Response;
let cloudflare: () => Response;
let listCalls: number;
let ran: string[];
let chat: string[];

beforeEach(() => {
  freshModules(T0);
  vi.stubEnv('OPENROUTER_API_KEY', SITE_KEY);
  db = createFakeAppDb();
  h.sql = db.sql;
  openrouter = () => Response.json({ data: [orModel('a/one:free', 'A: One (free)'), orModel('paid/big', 'Big', '0.00001')] });
  cloudflare = () => Response.json(catalog(cfModel(CF, 0.2, 0.3)));
  listCalls = 0;
  ran = [];
  chat = [];
  h.aiRun = async (model: string) => {
    ran.push(model);
    return { response: 'ok' };
  };
  vi.stubGlobal('fetch', async (raw: string, init?: RequestInit) => {
    const url = new URL(raw);
    if (isListUrl(url)) {
      listCalls++;
      return url.hostname === 'openrouter.ai' ? openrouter() : cloudflare();
    }
    chat.push(JSON.parse(String(init!.body)).model);
    return Response.json({ error: { message: 'no route', code: 401 } }, { status: 401 });
  });
});
afterEach(undoFakes);

const lists = async (): Promise<SiteModelList[]> => (await (await (await import('@/app/api/ai-models/route')).GET()).json()).lists;
const pick = async (model: string) =>
  (await import('@/lib/ai/site-models')).readAiPick({ url: `https://p.test/x?model=${encodeURIComponent(model)}`, headers: new Headers() });
const later = () => vi.setSystemTime(Date.now() + 601_000);

describe('GET /api/ai-models', () => {
  it('follows the providers: an added model appears, a removed one is gone', async () => {
    expect(await lists()).toEqual([
      { provider: 'openrouter', models: [{ id: 'a/one:free', name: 'A: One' }] },
      { provider: 'workers-ai', models: [{ id: CF, name: 'gpt-oss-20b' }] },
    ]);
    openrouter = () => Response.json({ data: [orModel('b/two:free', 'B: Two (free)')] });
    cloudflare = () => Response.json(catalog(cfModel('@cf/new/model', 1, 1)));
    later();
    expect((await lists()).map((l) => l.models.map((m) => m.id))).toEqual([['b/two:free'], ['@cf/new/model']]);
  });

  it('asks each provider once in 10 minutes', async () => {
    await lists();
    await lists();
    expect(listCalls).toBe(2);
  });

  it('a zero token price without `:free` is not offered: such a model can bill per request', async () => {
    openrouter = () => Response.json({ data: [orModel('a/one:free'), orModel('music/pro')] });
    expect((await lists())[0]!.models.map((m) => m.id)).toEqual(['a/one:free']);
    expect(await pick('music/pro')).toBeNull();
  });

  it("a failed list gives the provider's own words, is not cached, and leaves the other list alone", async () => {
    openrouter = () => Response.json({ error: { message: 'Down for maintenance' } }, { status: 503 });
    const [or, cf] = await lists();
    expect(or).toEqual({ provider: 'openrouter', models: [], error: 'Down for maintenance (HTTP 503)' });
    expect(cf!.models).toHaveLength(1);
    openrouter = () => Response.json({ data: [orModel('a/one:free')] });
    expect((await lists())[0]).toEqual({ provider: 'openrouter', models: [{ id: 'a/one:free', name: 'a/one:free' }] });
  });
});

describe('a pick without a key is checked against the live list', () => {
  it('a listed model runs; a paid one and one the provider removed do not', async () => {
    expect(await pick('a/one:free')).toEqual({ model: 'a/one:free' });
    expect(await pick(CF)).toEqual({ model: CF });
    expect(await pick('paid/big')).toBeNull();
    expect(await pick('gone/model:free')).toBeNull();
    expect(await pick('@cf/gone/model')).toBeNull();
  });

  it("no list → no call, and the AI route answers with the provider's own words", async () => {
    openrouter = () => Response.json({ error: { message: 'Down for maintenance' } }, { status: 503 });
    const { GET } = await import('@/app/api/insights/[slug]/route');
    const res = await GET(new NextRequest('https://p.test/api/insights/traditional?model=a%2Fone%3Afree'), { params: Promise.resolve({ slug: 'traditional' }) });
    expect([res.status, await res.json()]).toEqual([
      502,
      { error: 'No AI model answered', code: 'list', message: 'Down for maintenance (HTTP 503)' },
    ]);
    expect(chat).toEqual([]);
  });
});

describe('the default', () => {
  const ask = async () => (await import('@/lib/ai/openrouter')).generateAiText({ prompt: 'p' });

  it('skips a model OpenRouter no longer lists', async () => {
    openrouter = () => Response.json({ data: [orModel(DEFAULT_FREE_MODELS[1])] });
    await ask();
    expect(chat).toEqual([DEFAULT_FREE_MODELS[1]]);
    expect(ran).toEqual([CF]);
  });

  it('keeps working when no list can be read, and still counts one call', async () => {
    openrouter = cloudflare = () => new Response('', { status: 500 });
    await ask();
    expect(chat).toEqual([DEFAULT_FREE_MODELS[0]]);
    expect(db.cache.get(BUDGET)?.data).toBe(1);
  });

  it('says what each provider said when all fail', async () => {
    h.aiRun = async () => { throw new Error('3036: You have used up your daily free allocation'); };
    openrouter = () => Response.json({ data: DEFAULT_FREE_MODELS.map((id) => orModel(id)) });
    await expect(ask()).rejects.toMatchObject({
      code: 'busy',
      detail: 'OpenRouter: no route (HTTP 401) · Cloudflare: 3036: You have used up your daily free allocation',
    });
  });
});

it('a picked model that would think past the token limit still answers', async () => {
  // As seen live on 2026-12-29: glm-4.7-flash was cut off while thinking; Mistral refuses `chat_template_kwargs`.
  h.aiRun = async (model: string, input: { chat_template_kwargs?: { enable_thinking?: boolean } }) => {
    if (model.startsWith('@cf/mistralai/')) {
      if (input.chat_template_kwargs) throw new Error('8007: chat_template is not supported for Mistral tokenizers.');
      return { response: 'ok' };
    }
    const thinks = input.chat_template_kwargs?.enable_thinking !== false;
    return { choices: [{ finish_reason: thinks ? 'length' : 'stop', message: { content: thinks ? null : 'ok' } }] };
  };
  const { generateWithWorkersAi } = await import('@/lib/ai/workers-ai');
  for (const model of ['@cf/zai-org/glm-4.7-flash', '@cf/mistralai/mistral-small-3.1-24b-instruct']) {
    cloudflare = () => Response.json(catalog(cfModel('@cf/zai-org/glm-4.7-flash', 0.06, 0.4), cfModel('@cf/mistralai/mistral-small-3.1-24b-instruct', 0.35, 0.56)));
    expect((await generateWithWorkersAi(model, { prompt: 'p' })).text).toBe('ok');
  }
});

describe('the daily Workers AI limit', () => {
  const run = async (model: string) => (await import('@/lib/ai/workers-ai')).generateWithWorkersAi(model, { prompt: 'p' });
  const used = () => Number(db.cache.get(BUDGET)?.data ?? 0);

  it('the default model takes one call, a dearer one takes its price', async () => {
    cloudflare = () => Response.json(catalog(cfModel(CF, 0.2, 0.3), cfModel('@cf/v/dear', 1.4, 4.4)));
    await run(CF);
    expect(used()).toBe(1);
    await run('@cf/v/dear');
    expect(used()).toBe(1 + 12);
  });

  it('a model without a price counts at the highest price in the catalog', async () => {
    cloudflare = () => Response.json(catalog(cfModel(CF, 0.2, 0.3), cfModel('@cf/v/dear', 1.4, 4.4), cfModel('@cf/v/new')));
    await run('@cf/v/new');
    expect(used()).toBe(12);
    await run('@cf/v/new');
    await expect(run('@cf/v/new')).rejects.toMatchObject({ code: 'busy' }); // 36 of 28
    expect(ran).toHaveLength(2);
    expect(used()).toBe(24); // a refused call is not counted
  });

  it('a model that costs more than the whole limit never runs', async () => {
    cloudflare = () => Response.json(catalog(cfModel('@cf/v/huge', 50, 50)));
    await expect(run('@cf/v/huge')).rejects.toMatchObject({ code: 'busy' });
    expect(ran).toEqual([]);
  });

  it.each(['4003', '5007', '5018'])('a model Cloudflare refuses (%s) costs no calls, and its words are kept', async (code) => {
    cloudflare = () => Response.json(catalog(cfModel(CF, 0.2, 0.3), cfModel('@cf/v/dear', 1.4, 4.4)));
    await run(CF);
    h.aiRun = async () => { throw new Error(`${code}: refused by Cloudflare`); };
    for (let i = 0; i < 3; i++) {
      await expect(run('@cf/v/dear')).rejects.toMatchObject({ code: 'model', detail: `${code}: refused by Cloudflare` });
    }
    expect(used()).toBe(1);
  });

  it('any other failure keeps the calls: Cloudflare may have run the model', async () => {
    h.aiRun = async () => { throw new Error('3046: Request timeout'); };
    await expect(run(CF)).rejects.toMatchObject({ code: 'failed' });
    expect(used()).toBe(1);
  });

  it('a refund across midnight goes to the day that was charged', async () => {
    vi.setSystemTime(Date.parse('2026-03-03T23:59:59Z'));
    h.aiRun = async () => {
      vi.setSystemTime(Date.parse('2026-03-04T00:00:01Z'));
      throw new Error('5018: refused');
    };
    await expect(run(CF)).rejects.toMatchObject({ code: 'model' });
    expect(used()).toBe(0);
    expect(db.cache.has('budget:workers-ai:2026-03-04')).toBe(false);
  });

  it('a failed refund does not hide why the model was refused', async () => {
    h.aiRun = async () => {
      db.down = new Error('database is down');
      throw new Error('5018: refused');
    };
    await expect(run(CF)).rejects.toMatchObject({ code: 'model', detail: '5018: refused' });
  });

  it('the counter statement does the same in real Postgres', async () => {
    const pg = new PGlite();
    h.sql = async (s: TemplateStringsArray, ...p: unknown[]) =>
      (await pg.query(s.reduce((q, part, i) => `${q}$${i}${part}`), p)).rows;
    await (await import('@/lib/data/cache')).withCache('x', 1, async () => 1); // creates the table
    cloudflare = () => Response.json(catalog(cfModel('@cf/v/dear', 1.4, 4.4)));
    await run('@cf/v/dear');
    await run('@cf/v/dear');
    await expect(run('@cf/v/dear')).rejects.toMatchObject({ code: 'busy' });
    const counted = async () => (await pg.query('SELECT data FROM data_cache WHERE key = $1', [BUDGET])).rows;
    expect(await counted()).toEqual([{ data: 24 }]);
    h.aiRun = async () => { throw new Error('5018: refused'); };
    await expect(run(CF)).rejects.toMatchObject({ code: 'model' });
    expect(await counted()).toEqual([{ data: 24 }]);
  }, 30_000);
});

it("OpenRouter's `raw` reason wins over its general sentence, key cut out", async () => {
  const { openRouterFailure } = await import('@/lib/ai/errors');
  const body = { error: { message: 'Provider returned error', metadata: { raw: 'glm is rate-limited upstream for sk-1234' } } };
  expect(openRouterFailure({ statusCode: 429, responseBody: JSON.stringify(body) }, 'sk-1234')).toEqual({
    status: 429,
    message: 'glm is rate-limited upstream for [key] (HTTP 429)',
  });
});
