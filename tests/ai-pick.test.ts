// The user picks the model (conv-685): the picked model is the one called, on
// the key that came with the request, and that key goes nowhere else. The
// OpenRouter HTTP call itself is faked, so the real SDK builds each request.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { AI_KEY_HEADER, DEFAULT_FREE_MODELS, DEFAULT_WORKERS_AI_MODEL, isModelId } from '@/lib/ai/models';
import { createFakeAppDb, type FakeAppDb } from './fake-app-sql';
import { catalog, cfModel, isListUrl, orModel } from './fake-model-lists';

vi.mock('server-only', () => ({}));
const h = vi.hoisted(() => ({ db: null as unknown, aiRun: null as unknown }));
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: async () => ({ env: { AI: { run: h.aiRun } } }) }));
vi.mock('@/lib/db', () => ({ get sql() { return (h.db as FakeAppDb).sql; } }));
vi.mock('yahoo-finance2', () => import('./fake-yahoo'));

const SITE_KEY = 'site-key-000';
const USER_KEY = 'sk-or-v1-user-secret-123';
const OWN = 'anthropic/claude-haiku-5.5';
const FREE = DEFAULT_FREE_MODELS[1];
const CF = DEFAULT_WORKERS_AI_MODEL;
const INSIGHTS = {
  opportunities: [],
  portfolioNotes: { actionSummary: 'Add', description: 'd', holdingAdjustments: [], riskNote: 'r', cashNote: 'c' },
};
const IMPACT = { articles: [{ n: 1, impact: 'bullish', reasoning: 'r' }] };

let db: FakeAppDb;
let calls: { model: string; auth: string | null }[];
let upstream: number;
let cfCalls: string[];
let logs: string[];

beforeEach(() => {
  vi.resetModules();
  logs = [];
  for (const m of ['error', 'warn', 'log', 'info'] as const) {
    vi.spyOn(console, m).mockImplementation((...a) => { logs.push(a.map((x) => `${x} ${JSON.stringify(x)}`).join(' ')); });
  }
  vi.stubEnv('OPENROUTER_API_KEY', SITE_KEY);
  vi.stubEnv('FINNHUB_API_KEY', 'test-key');
  h.db = db = createFakeAppDb();
  calls = [];
  upstream = 200;
  cfCalls = [];
  h.aiRun = async (model: string, input: object) => {
    cfCalls.push(model);
    const text = JSON.stringify(JSON.stringify(input).includes('TASK: Generate investment insights') ? INSIGHTS : IMPACT);
    return { choices: [{ message: { content: `\`\`\`json\n${text}\n\`\`\`` } }] };
  };
  vi.stubGlobal('fetch', async (raw: string | URL, init?: RequestInit) => {
    const url = new URL(raw);
    if (isListUrl(url)) {
      return Response.json(url.hostname === 'openrouter.ai' ? { data: DEFAULT_FREE_MODELS.map((id) => orModel(id)) } : catalog(cfModel(CF, 0.2, 0.3)));
    }
    if (url.hostname === 'finnhub.io') {
      if (url.pathname.endsWith('/recommendation')) return Response.json([]);
      return Response.json([{ id: 1, headline: 'H1', summary: '', source: 'S', url: 'https://n.test/1', image: '', category: '', datetime: Date.now() / 1000 - 60, related: '' }]);
    }
    if (url.hostname !== 'openrouter.ai') return new Response('', { status: 503 });
    const body = JSON.parse(String(init!.body));
    calls.push({ model: body.model, auth: new Headers(init!.headers).get('authorization') });
    if (upstream !== 200) {
      return Response.json({ error: { message: `refused for ${USER_KEY}`, code: upstream } }, { status: upstream });
    }
    const text = JSON.stringify(JSON.stringify(body).includes('TASK: Generate investment insights') ? INSIGHTS : IMPACT);
    return Response.json({
      id: 'r', created_at: 1, model: body.model, status: 'completed',
      output: [{ type: 'message', role: 'assistant', id: 'm', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] }],
      usage: { input_tokens: 1, output_tokens: 1 },
    });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const ROUTES = [
  ['insights', '/api/insights/traditional', () => import('@/app/api/insights/[slug]/route')],
  ['news impact', '/api/news/traditional/impact', () => import('@/app/api/news/[slug]/impact/route')],
] as const;

describe.each(ROUTES)('%s: the user picks the model', (_name, path, load) => {
  const get = async (model?: string, key?: string) => {
    const { GET } = await load();
    const res = await GET(
      new NextRequest(`https://pennyvest.test${path}?locale=en${model ? `&model=${encodeURIComponent(model)}` : ''}`, {
        headers: key ? { [AI_KEY_HEADER]: key } : {},
      }),
      { params: Promise.resolve({ slug: 'traditional' }) },
    );
    return { status: res.status, body: await res.json() };
  };

  it('no pick → the default list on the site key', async () => {
    expect((await get()).status).toBe(200);
    expect(calls).toEqual([{ model: DEFAULT_FREE_MODELS[0], auth: `Bearer ${SITE_KEY}` }]);
  });

  it('a picked free model is the one called, on the site key', async () => {
    expect(await get(FREE)).toMatchObject({ status: 200, body: { model: FREE } });
    expect(calls).toEqual([{ model: FREE, auth: `Bearer ${SITE_KEY}` }]);
  });

  it("the user's own model is called with the user's key, also when the site has none", async () => {
    vi.stubEnv('OPENROUTER_API_KEY', '');
    expect(await get(OWN, USER_KEY)).toMatchObject({ status: 200, body: { model: OWN } });
    expect(calls).toEqual([{ model: OWN, auth: `Bearer ${USER_KEY}` }]);
  });

  it('a picked Cloudflare model runs on the Workers AI binding, also when the site has no OpenRouter key', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', '');
    const { status, body } = await get(CF);
    expect({ status, model: body.model }).toEqual({ status: 200, model: CF });
    expect(JSON.stringify(body)).toContain(path.endsWith('/impact') ? '"impact":"bullish"' : '"actionSummary":"Add"');
    expect(cfCalls).toEqual([CF]);
    expect(calls).toEqual([]);
    await get(CF);
    expect(cfCalls).toHaveLength(1); // its own cache entry
  });

  it('the Cloudflare model stops at the daily limit and says so', async () => {
    const { WORKERS_AI_DAILY_CALLS } = await import('@/lib/ai/workers-ai');
    const key = `budget:workers-ai:${new Date().toISOString().slice(0, 10)}`;
    db.cache.set(key, { data: WORKERS_AI_DAILY_CALLS });
    expect(await get(CF)).toMatchObject({ status: 502, body: { code: 'busy' } });
    expect(cfCalls).toEqual([]);
  });

  it('a paid model without a key is refused before any AI call', async () => {
    expect(await get(OWN)).toMatchObject({ status: 400, body: { code: 'model' } });
    expect(calls).toEqual([]);
  });

  it('each model has its own cache entry; the same pick is served from it', async () => {
    await get();
    await get(FREE);
    await get(OWN, USER_KEY);
    await get(OWN, USER_KEY);
    expect(calls.map((c) => c.model)).toEqual([DEFAULT_FREE_MODELS[0], FREE, OWN]);
  });

  it("the site's own key refused → the user is not told to check a key they never entered", async () => {
    upstream = 401;
    expect(await get(FREE)).toMatchObject({ status: 502, body: { code: 'site', message: 'refused for sk-or-v1-user-secret-123 (HTTP 401)' } });
  });

  it("a failed pick names the reason, tries no other model, is not cached, and the user's key is in no log, response or cache row", async () => {
    upstream = 401;
    const bad = await get(OWN, USER_KEY);
    expect(bad).toMatchObject({ status: 502, body: { code: 'key', message: 'refused for [key] (HTTP 401)' } });
    expect(calls.map((c) => c.model)).toEqual([OWN]);
    upstream = 200;
    const good = await get(OWN, USER_KEY);
    expect(good.status).toBe(200);
    const kept = JSON.stringify([bad.body, good.body, logs, [...db.cache.entries()]]);
    expect(kept).toContain(OWN);
    expect(kept).not.toContain(USER_KEY);
  });
});

it('model ids: OpenRouter ids pass; presets and junk do not', () => {
  for (const id of [OWN, FREE, '~z-ai/glm-latest:free']) expect(isModelId(id)).toBe(true);
  for (const id of ['gpt', 'a/b@preset/x', '@preset/x', 'a/b c', `a/${'x'.repeat(200)}`]) expect(isModelId(id)).toBe(false);
});

describe('browser side: the request carries the pick', () => {
  const send = async (settings: object) => {
    const { fetchWithPick } = await import('@/lib/ai/pick-store');
    const seen: { url: string; headers: Record<string, string> }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      seen.push({ url, headers: init.headers as Record<string, string> });
      return Response.json({});
    });
    await fetchWithPick('/api/x?locale=en', JSON.stringify(settings), new AbortController().signal);
    return seen[0]!;
  };

  it('own model: the key goes in the header, never in the URL', async () => {
    const r = await send({ mode: 'own', ownModel: OWN, ownKey: USER_KEY });
    expect(r).toEqual({ url: `/api/x?locale=en&model=${encodeURIComponent(OWN)}`, headers: { [AI_KEY_HEADER]: USER_KEY } });
  });

  it('a saved key is not sent with a free or default pick', async () => {
    const saved = { ownModel: OWN, ownKey: USER_KEY };
    expect(await send({ mode: 'free', free: FREE, ...saved })).toEqual({ url: `/api/x?locale=en&model=${encodeURIComponent(FREE)}`, headers: {} });
    expect(await send({ mode: 'auto', ...saved })).toEqual({ url: '/api/x?locale=en', headers: {} });
  });

  it('a pick that is not a free id, or a missing key, falls back to the default', async () => {
    expect((await send({ mode: 'free', free: 'paid/model' })).url).toBe('/api/x?locale=en');
    expect((await send({ mode: 'own', ownModel: OWN })).url).toBe('/api/x?locale=en');
  });
});
