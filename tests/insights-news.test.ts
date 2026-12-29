// Cache, news and AI layers: withCache, Finnhub → news_cache, the free-model
// failover, and the insights / impact routes. SQL, fetch and the AI SDK's
// generateText are faked; everything between them is real.
//
// `it.fails` + "BUG:" = a confirmed product bug, asserted as it SHOULD behave.
// The suite turns red when the bug is fixed; then change it.fails to it.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { getStrategyConfig } from '@/lib/strategies';
import { DEFAULT_FREE_MODELS } from '@/lib/ai/models';
import { buildInsightsPrompt } from '@/lib/ai/insights-prompt';
import { catalog, cfModel, isListUrl } from './fake-model-lists';
import { createFakeAppDb, type FakeAppDb } from './fake-app-sql';
import { freshModules, undoFakes } from './fresh';

vi.mock('server-only', () => ({}));
const h = vi.hoisted(() => ({ db: null as unknown, generate: vi.fn(), workersAi: vi.fn() }));
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: async () => ({ env: { AI: { run: h.workersAi } } }) }));
vi.mock('@/lib/db', () => ({ get sql() { return (h.db as FakeAppDb).sql; } }));
vi.mock('ai', async (orig) => ({ ...(await orig<typeof import('ai')>()), generateText: h.generate }));
vi.mock('yahoo-finance2', () => import('./fake-yahoo'));

const T0 = Date.parse('2026-03-03T15:00:00Z');
const item = (id: number, hoursAgo: number) => ({
  id, headline: `H${id}`, summary: '', source: 'S', url: `https://n.test/${id}`, image: '', category: '',
  datetime: T0 / 1000 - hoursAgo * 3600, related: '',
});
let db: FakeAppDb;
let company: Record<string, ReturnType<typeof item>[]>;
let market: ReturnType<typeof item>[];
let finnhubUp: boolean;
let finnhubCalls: string[];

beforeEach(() => {
  freshModules(T0);
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key');
  vi.stubEnv('FINNHUB_API_KEY', 'test-key');
  h.db = db = createFakeAppDb();
  h.generate.mockReset();
  h.workersAi.mockReset().mockRejectedValue(new Error('workers ai down'));
  company = {};
  market = [];
  finnhubUp = true;
  finnhubCalls = [];
  vi.stubGlobal('fetch', async (raw: string) => {
    const url = new URL(raw);
    if (url.hostname !== 'finnhub.io') return new Response('', { status: 503 });
    if (url.pathname.endsWith('/recommendation')) return Response.json([]);
    finnhubCalls.push(url.searchParams.get('symbol') ?? `market:${url.searchParams.get('category')}`);
    if (!finnhubUp) return new Response('', { status: 429 });
    const symbol = url.searchParams.get('symbol');
    return Response.json(symbol ? (company[symbol] ?? []) : market);
  });
});
afterEach(undoFakes);

const ctx = (slug: string) => ({ params: Promise.resolve({ slug }) });
const req = (path: string) => new NextRequest(`https://pennyvest.test${path}`);
const ids = (r: { articles: { id: string }[] }) => r.articles.map((a) => a.id);
const strategy = (slug: string) => getStrategyConfig(slug)!;

describe('withCache', () => {
  it('serves the stored value until the TTL, then refetches', async () => {
    const { withCache } = await import('@/lib/data/cache');
    let n = 0;
    const read = () => withCache('k', 60, async () => ++n);
    expect(await read()).toEqual({ data: 1, cachedAt: T0 });
    vi.setSystemTime(T0 + 59_000);
    expect(await read()).toEqual({ data: 1, cachedAt: T0 });
    vi.setSystemTime(T0 + 60_000);
    expect(await read()).toEqual({ data: 2, cachedAt: T0 + 60_000 });
  });

  it('a database outage falls through to the source; a failing source is not cached', async () => {
    const { withCache } = await import('@/lib/data/cache');
    db.down = new Error('db down');
    expect((await withCache('k', 60, async () => 'live')).data).toBe('live');
    db.down = null;
    await expect(withCache('k', 60, async () => { throw new Error('upstream'); })).rejects.toThrow('upstream');
    expect(db.cache.size).toBe(0);
  });
});

describe('strategy news', () => {
  it('top 3 holdings by weight, deduplicated, newest first, limited, then cached', async () => {
    company = { NVDA: [item(1, 5), item(2, 1)], TSLA: [item(2, 1), item(3, 3)], ARKK: [item(4, 9)] };
    const { getNewsForStrategy } = await import('@/lib/data/news');
    expect(ids(await getNewsForStrategy(strategy('future-tech'), 3))).toEqual(['2', '3', '1']);
    expect(finnhubCalls).toEqual(['NVDA', 'TSLA', 'ARKK']);
    vi.setSystemTime(T0 + 60_000);
    expect(ids(await getNewsForStrategy(strategy('future-tech'), 3))).toEqual(['2', '3', '1']);
    expect(finnhubCalls).toHaveLength(3);
  });

  it('the all-crypto fund uses crypto market news', async () => {
    market = [item(7, 1)];
    const { getNewsForStrategy } = await import('@/lib/data/news');
    expect(ids(await getNewsForStrategy(strategy('crypto')))).toEqual(['7']);
    expect(finnhubCalls).toEqual(['market:crypto']);
  });

  it('routes: Finnhub down → 200 with no articles; unknown fund → 404; DB down → 503', async () => {
    finnhubUp = false;
    const { GET } = await import('@/app/api/news/[slug]/route');
    const res = await GET(req('/api/news/traditional'), ctx('traditional'));
    expect([res.status, (await res.json()).articles]).toEqual([200, []]);
    expect((await GET(req('/api/news/nope'), ctx('nope'))).status).toBe(404);
    db.down = new Error('db down');
    expect((await GET(req('/api/news/traditional'), ctx('traditional'))).status).toBe(503);
  });

  it.fails('BUG: an article shared by two feeds stays in both', async () => {
    company = { NVDA: [item(1, 1), item(2, 2)] };
    market = [item(1, 1)];
    const { getNewsForStrategy, getMarketNews } = await import('@/lib/data/news');
    await getNewsForStrategy(strategy('future-tech'));
    await getMarketNews();
    expect(ids(await getNewsForStrategy(strategy('future-tech')))).toEqual(['1', '2']);
  });
});

describe('free-model failover', () => {
  it('tries the models in order and stops at the first success', async () => {
    h.generate.mockRejectedValueOnce(new Error('429')).mockResolvedValueOnce({ text: 'ok' });
    const { generateAiText } = await import('@/lib/ai/openrouter');
    expect((await generateAiText({ prompt: 'p' })).text).toBe('ok');
    expect(h.generate.mock.calls.map(([a]) => a.model.modelId)).toEqual(DEFAULT_FREE_MODELS.slice(0, 2));
  });

  it('every OpenRouter model failing → Workers AI answers; only :free models are listed', async () => {
    h.generate.mockRejectedValue(new Error('429'));
    h.workersAi.mockResolvedValue({ response: 'from cloudflare' });
    const { generateAiText } = await import('@/lib/ai/openrouter');
    expect((await generateAiText({ prompt: 'p' })).text).toBe('from cloudflare');
    expect(h.generate).toHaveBeenCalledTimes(DEFAULT_FREE_MODELS.length);
    expect(DEFAULT_FREE_MODELS.every((id) => id.endsWith(':free'))).toBe(true);
  });
});

describe('the default when the OpenRouter key is refused', () => {
  beforeEach(() => h.generate.mockRejectedValue(Object.assign(new Error('User not found'), { statusCode: 401 })));

  it('goes to Workers AI after one refused call, not one per model', async () => {
    h.workersAi.mockResolvedValue({ response: 'ok' });
    const { generateAiText } = await import('@/lib/ai/openrouter');
    expect((await generateAiText({ prompt: 'p' })).text).toBe('ok');
    expect(h.generate).toHaveBeenCalledTimes(1);
  });

  it('news and picks stop at the shared limit; the default insights still get their reserve, up to the day limit', async () => {
    h.workersAi.mockResolvedValue({ response: 'ok' });
    const { generateAiText } = await import('@/lib/ai/openrouter');
    const { WORKERS_AI_DAILY_CALLS, WORKERS_AI_SHARED_CALLS } = await import('@/lib/ai/workers-ai');
    const drain = async (limit?: number) => {
      const results = await Promise.allSettled(Array.from({ length: 60 }, () => generateAiText({ prompt: 'p' }, undefined, limit)));
      return results.filter((r) => r.status === 'fulfilled').length;
    };
    expect(await drain()).toBe(WORKERS_AI_SHARED_CALLS);
    expect(await drain(WORKERS_AI_DAILY_CALLS)).toBe(WORKERS_AI_DAILY_CALLS - WORKERS_AI_SHARED_CALLS);
  });
});

describe('/api/news/[slug]/impact', () => {
  const call = async (query = '') => {
    const { GET } = await import('@/app/api/news/[slug]/impact/route');
    return GET(req(`/api/news/future-tech/impact${query}`), ctx('future-tech'));
  };
  beforeEach(() => { company = { NVDA: [1, 2, 3, 4, 5].map((n) => item(n, n)) }; });
  /** An answer for the articles in the prompt, by their headline's number; `skip` leaves some out. */
  const analyse = (prompt: string, skip: number[] = []) => ({
    articles: [...prompt.matchAll(/^Article (\d+) title: H(\d+)$/gm)]
      .map(([, n, id]) => ({ n: Number(n), id: Number(id) }))
      .filter(({ id }) => !skip.includes(id))
      .map(({ n, id }) => ({ n, impact: 'bullish', reasoning: `r${id}` })),
  });
  const answering = (skip?: number[]) =>
    h.generate.mockImplementation(async ({ prompt }: { prompt: string }) => ({ output: analyse(prompt, skip) }));
  const impactsOf = async (res: Response) =>
    Object.fromEntries(Object.entries((await res.json()).impacts as Record<string, { reasoning: string }>).map(([id, v]) => [id, v.reasoning]));

  it('five uncached articles cost one AI call, each article gets its own answer, and the next view costs none', async () => {
    answering();
    const all = { 1: 'r1', 2: 'r2', 3: 'r3', 4: 'r4', 5: 'r5' };
    expect(await impactsOf(await call())).toEqual(all);
    expect(await impactsOf(await call())).toEqual(all);
    expect(h.generate).toHaveBeenCalledTimes(1);
  });

  it('a new article is the only one sent to the AI', async () => {
    answering();
    await call();
    company = { NVDA: [item(6, 0), ...company.NVDA!.slice(0, 4)] };
    vi.setSystemTime(T0 + 301_000); // the news list is refetched
    expect(await impactsOf(await call())).toEqual({ 6: 'r6', 1: 'r1', 2: 'r2', 3: 'r3', 4: 'r4' });
    expect(h.generate).toHaveBeenCalledTimes(2);
    expect(h.generate.mock.calls[1]![0].prompt.match(/title: .*/g)).toEqual(['title: H6']);
  });

  it('an article the answer leaves out has no badge, the others keep theirs, and it is asked again after 5 minutes', async () => {
    answering([2]);
    const res = await call();
    expect(res.status).toBe(200);
    expect(await impactsOf(res)).toEqual({ 1: 'r1', 3: 'r3', 4: 'r4', 5: 'r5' });
    await call();
    expect(h.generate).toHaveBeenCalledTimes(1);
    answering();
    vi.setSystemTime(T0 + 301_000);
    expect(await impactsOf(await call())).toMatchObject({ 2: 'r2' });
    expect(h.generate.mock.calls[1]![0].prompt.match(/title: .*/g)).toEqual(['title: H2']);
  });

  it('a zh-HK request ends with the language instruction, after the English articles', async () => {
    answering();
    await call('?locale=zh-HK');
    expect(h.generate.mock.calls[0]![0].prompt.split('\n').at(-1)).toContain('必須以繁體中文');
  });

  it('a very long article is cut before it is sent', async () => {
    company = { NVDA: [{ ...item(1, 1), summary: 'x'.repeat(12_000) }] };
    answering();
    await call();
    expect(h.generate.mock.calls[0]![0].prompt.length).toBeLessThan(2000);
  });

  it('no AI key → one Workers AI call answers for the whole list', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', '');
    h.workersAi.mockImplementation(async (_model: string, input: { messages: { content: string }[] }) => ({
      response: JSON.stringify(analyse(input.messages.at(-1)!.content)),
    }));
    expect(Object.keys((await (await call()).json()).impacts)).toHaveLength(5);
    expect(h.workersAi).toHaveBeenCalledTimes(1);
    expect(h.generate).not.toHaveBeenCalled();
  });

  it.each([
    ['a bad entry', '{"articles":[{"n":1,"impact":"bullish","reasoning":"r1"},{"n":2,"impact":"up","reasoning":"r2"},{"n":3,"impact":"bearish","reasoning":"r3"}]}'],
    ['an answer cut off at the token limit', '{"articles":[{"n":1,"impact":"bullish","reasoning":"r1"},{"n":3,"impact":"bearish","reasoning":"r3"},{"n":4,"impact":"neu'],
  ])('%s loses only that article', async (_name, response) => {
    vi.stubEnv('OPENROUTER_API_KEY', '');
    h.workersAi.mockResolvedValue({ response });
    const res = await call();
    expect(res.status).toBe(200);
    expect(await impactsOf(res)).toEqual({ 1: 'r1', 3: 'r3' });
  });

  it('no model answers → an error, not a 200 with no impacts; asked again after 5 minutes', async () => {
    h.generate.mockRejectedValue(new Error('429'));
    const res = await call();
    expect([res.status, (await res.json()).code]).toEqual([502, 'failed']);
    answering();
    vi.setSystemTime(T0 + 301_000);
    expect((await call()).status).toBe(200);
  });

  it('no articles → 200, nothing to analyse', async () => {
    company = {};
    expect((await call()).status).toBe(200);
  });

  it('an unknown locale is treated as English and shares its cache', async () => {
    answering();
    await call('?locale=en');
    await call('?locale=xx');
    expect(h.generate).toHaveBeenCalledTimes(1);
  });
});

describe('the default when its daily calls are used up', () => {
  it.each([
    ['insights', () => import('@/app/api/insights/[slug]/route')],
    ['news impact', () => import('@/app/api/news/[slug]/impact/route')],
  ])('%s says busy, also when the failure comes from the cache', async (_name, load) => {
    vi.stubEnv('OPENROUTER_API_KEY', '');
    company = { JNJ: [item(1, 1)] };
    const { WORKERS_AI_DAILY_CALLS } = await import('@/lib/ai/workers-ai');
    db.cache.set(`budget:workers-ai:${new Date(T0).toISOString().slice(0, 10)}`, { data: WORKERS_AI_DAILY_CALLS });
    const { GET } = await load();
    for (let view = 0; view < 2; view++) {
      const res = await GET(req('/api/x/traditional?locale=en'), ctx('traditional'));
      expect([res.status, (await res.json()).code]).toEqual([502, 'busy']);
    }
    expect(h.workersAi).not.toHaveBeenCalled();
  });
});

describe('/api/insights/[slug]', () => {
  const GOOD = {
    opportunities: [{ title: 'T' }],
    portfolioNotes: { actionSummary: 'Add', description: 'd', holdingAdjustments: [], riskNote: 'r', cashNote: 'c' },
  };
  const get = async (locale = 'en') => {
    const { GET } = await import('@/app/api/insights/[slug]/route');
    return GET(req(`/api/insights/traditional?locale=${locale}`), ctx('traditional'));
  };
  const call = async (locale = 'en') => {
    const res = await get(locale);
    expect(res.status).toBe(200);
    return (await res.json()).data;
  };
  const reply = (text: string) => h.generate.mockResolvedValue({ text });

  it.each([
    ['bare JSON', JSON.stringify(GOOD)],
    ['fenced JSON', '```json\n' + JSON.stringify(GOOD) + '\n```'],
    ['think block then JSON', `<think>hmm</think>\n${JSON.stringify(GOOD)}`],
  ])('parses %s and caches it for the day', async (_name, text) => {
    reply(text);
    expect(await call()).toEqual(GOOD);
    await call();
    expect(h.generate).toHaveBeenCalledTimes(1);
  });

  it.each([['prose', 'Sorry, I cannot.'], ['wrong shape', '{"opportunities":[]}']])(
    '%s → an error, no made-up advice', async (_name, text) => {
      reply(text);
      const res = await get();
      expect([res.status, await res.json()]).toEqual([502, { error: 'No AI model answered', code: 'failed' }]);
    });

  it('no AI key → Workers AI answers, cached for the day', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', '');
    h.workersAi.mockResolvedValue({ response: JSON.stringify(GOOD) });
    expect(await call()).toEqual(GOOD);
    await call();
    expect(h.workersAi).toHaveBeenCalledTimes(1);
  });

  it.fails('BUG: parses a think block followed by fenced JSON', async () => {
    reply('<think>hmm</think>\n```json\n' + JSON.stringify(GOOD) + '\n```');
    expect(await call()).toEqual(GOOD);
  });

  it('an AI outage is an error for 5 minutes, never the answer for 24 h', async () => {
    h.generate.mockRejectedValue(new Error('429'));
    expect((await get()).status).toBe(502);
    const asked = h.generate.mock.calls.length;
    expect((await get()).status).toBe(502);
    expect(h.generate).toHaveBeenCalledTimes(asked); // remembered, not asked again on every view
    reply(JSON.stringify(GOOD));
    vi.setSystemTime(T0 + 301_000);
    expect(await call()).toEqual(GOOD);
  });

  it('junk ?locale= values do not each trigger a new AI generation', async () => {
    reply(JSON.stringify(GOOD));
    await call('en');
    await call('junk-1');
    await call('junk-2');
    expect(h.generate).toHaveBeenCalledTimes(1);
  });

  describe('a picked Cloudflare model that writes broken JSON', () => {
    // As seen live on 2026-12-29 from glm-4.7-flash: complete, but a brace is missing.
    const BROKEN = JSON.stringify(GOOD).replace('}]', ']');
    const CHEAP = '@cf/zai-org/glm-4.7-flash';
    const DEAR = '@cf/zai-org/glm-5.3';
    const answers = (...texts: string[]) => texts.forEach((response) => h.workersAi.mockResolvedValueOnce({ response }));
    const ask = async (model: string, locale = 'en') => {
      const res = await get(`${locale}&model=${encodeURIComponent(model)}`);
      return [res.status, await res.json()];
    };
    beforeEach(() => {
      const other = globalThis.fetch;
      vi.stubGlobal('fetch', async (raw: string) =>
        isListUrl(new URL(raw)) ? Response.json(catalog(cfModel(CHEAP, 0.06, 0.4), cfModel(DEAR, 1.4, 4.4))) : other(raw));
    });

    it('is asked once more, and the good answer is cached', async () => {
      answers(BROKEN, JSON.stringify(GOOD));
      expect(await ask(CHEAP)).toMatchObject([200, { data: GOOD }]);
      expect(await ask(CHEAP)).toMatchObject([200, { data: GOOD }]);
      expect(h.workersAi).toHaveBeenCalledTimes(2);
    });

    it.each([['broken twice', 'en', BROKEN], ['broken, then English for zh-HK', 'zh-HK', JSON.stringify(GOOD)]])(
      '%s → an error after two calls', async (_name, locale, second) => {
        answers(BROKEN, second, JSON.stringify(GOOD));
        expect(await ask(CHEAP, locale)).toMatchObject([502, { code: 'failed' }]);
        expect(h.workersAi).toHaveBeenCalledTimes(2);
      });

    it('a dear model is not asked again', async () => {
      answers(BROKEN, JSON.stringify(GOOD));
      expect(await ask(DEAR)).toMatchObject([502, { code: 'failed' }]);
      expect(h.workersAi).toHaveBeenCalledTimes(1);
    });
  });

  it('the default is not asked again: its reserve has no room for it', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', '');
    h.workersAi.mockResolvedValue({ response: '{"opportunities":[{]}' });
    expect((await get()).status).toBe(502);
    expect(h.workersAi).toHaveBeenCalledTimes(1);
  });

  describe('zh-HK', () => {
    const ZH = {
      opportunities: [{ title: '加碼 KO', description: '現金流穩定。', logic: '分析員普遍看好。', horizon: '6-12 個月' }],
      portfolioNotes: { actionSummary: '持有核心', description: '觀望為主。', holdingAdjustments: [{ ticker: 'KO', action: 'hold', reasoning: '走勢平穩。' }], riskNote: '注意利率風險。', cashNote: '保留現金。' },
    };
    // One Chinese title does not make an English answer readable.
    const MOSTLY_ENGLISH = { ...GOOD, opportunities: [{ title: '加碼 KO', description: 'Steady cash flow.', logic: 'Analysts are bullish.' }] };

    it.each([['English', GOOD], ['mostly English', MOSTLY_ENGLISH]])('%s answer → asked again, and only the Chinese one is cached', async (_name, first) => {
      h.generate.mockResolvedValueOnce({ text: JSON.stringify(first) }).mockResolvedValueOnce({ text: JSON.stringify(ZH) });
      expect(await call('zh-HK')).toEqual(ZH);
      expect(await call('zh-HK')).toEqual(ZH);
      expect(h.generate).toHaveBeenCalledTimes(2);
    });

    it('English twice → an error after one retry, no English in the cache, asked again after 5 minutes', async () => {
      reply(JSON.stringify(GOOD));
      const res = await get('zh-HK');
      expect([res.status, (await res.json()).code]).toEqual([502, 'failed']);
      expect(h.generate).toHaveBeenCalledTimes(2);
      expect(JSON.stringify([...db.cache.entries()])).not.toContain('actionSummary');
      reply(JSON.stringify(ZH));
      vi.setSystemTime(T0 + 301_000);
      expect(await call('zh-HK')).toEqual(ZH);
    });

    it('a Chinese answer costs one call, and the prompt ends with the language, naming the fields', async () => {
      reply(JSON.stringify(ZH));
      await call('zh-HK');
      expect(h.generate).toHaveBeenCalledTimes(1);
      const last = h.generate.mock.calls[0]![0].prompt.split('\n').at(-1);
      for (const word of ['繁體中文', 'title', 'reasoning', 'riskNote']) expect(last).toContain(word);
    });
  });

  it.fails('BUG: the prompt lists a holding whose price is flat on the day', () => {
    const prompt = buildInsightsPrompt({
      strategyName: 'x', strategySlug: 'x', recommendations: {}, newsHeadlines: [], cumulativeReturnPct: 0, locale: 'en',
      allocations: [{ ticker: 'FLAT', weight: 1, assetClass: 'equity' }],
      prices: { FLAT: { price: 100, changePct: 0 } },
    });
    expect(prompt).toContain('- FLAT (100%');
  });
});
