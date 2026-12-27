// Cache, news and AI layers: withCache, Finnhub → news_cache, the free-model
// failover, and the insights / impact routes. SQL, fetch and the AI SDK's
// generateText are faked; everything between them is real.
//
// `it.fails` + "BUG:" = a confirmed product bug, asserted as it SHOULD behave.
// The suite turns red when the bug is fixed; then change it.fails to it.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { getStrategyConfig } from '@/lib/strategies';
import { FREE_MODELS } from '@/lib/ai/models';
import { buildInsightsPrompt } from '@/lib/ai/insights-prompt';
import { createFakeAppDb, type FakeAppDb } from './fake-app-sql';

vi.mock('server-only', () => ({}));
const h = vi.hoisted(() => ({ db: null as unknown, generate: vi.fn(), workersAi: vi.fn() }));
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: async () => ({ env: { AI: { run: h.workersAi } } }) }));
vi.mock('@/lib/db', () => ({ get sql() { return (h.db as FakeAppDb).sql; } }));
vi.mock('ai', async (orig) => ({ ...(await orig<typeof import('ai')>()), generateText: h.generate }));
vi.mock('yahoo-finance2', () => ({
  default: class {
    async chart() { throw new Error('offline'); }
    async quote(tickers: string[]) {
      return tickers.map((symbol) => ({ symbol, regularMarketPrice: 100, regularMarketChangePercent: 1 }));
    }
  },
}));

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
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['Date'], now: T0 });
  for (const m of ['error', 'warn'] as const) vi.spyOn(console, m).mockImplementation(() => {});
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
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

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
    expect(h.generate.mock.calls.map(([a]) => a.model.modelId)).toEqual(FREE_MODELS.slice(0, 2).map((m) => m.id));
  });

  it('every OpenRouter model failing → Workers AI answers; only :free models are listed', async () => {
    h.generate.mockRejectedValue(new Error('429'));
    h.workersAi.mockResolvedValue({ response: 'from cloudflare' });
    const { generateAiText } = await import('@/lib/ai/openrouter');
    expect((await generateAiText({ prompt: 'p' })).text).toBe('from cloudflare');
    expect(h.generate).toHaveBeenCalledTimes(FREE_MODELS.length);
    expect(FREE_MODELS.every((m) => m.id.endsWith(':free'))).toBe(true);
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
  beforeEach(() => { company = { NVDA: [item(1, 1), item(2, 2)] }; });

  it('returns the analyses that worked and omits the ones that failed', async () => {
    h.generate.mockImplementation(async ({ prompt }: { prompt: string }) => {
      if (prompt.includes('H2')) throw new Error('429');
      return { output: { summary: 's', impact: 'bullish', reasoning: 'r' } };
    });
    const res = await call();
    expect(res.status).toBe(200);
    expect((await res.json()).impacts).toEqual({ 1: { impact: 'bullish', reasoning: 'r' } });
  });

  it('no AI key → Workers AI answers', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', '');
    h.workersAi.mockResolvedValue({ response: '{"summary":"s","impact":"bearish","reasoning":"r"}' });
    expect((await (await call()).json()).impacts).toMatchObject({ 1: { impact: 'bearish' }, 2: { impact: 'bearish' } });
    expect(h.generate).not.toHaveBeenCalled();
  });

  it('no model answers → an error, not a 200 with no impacts; asked again after 5 minutes', async () => {
    h.generate.mockRejectedValue(new Error('429'));
    expect((await call()).status).toBe(502);
    h.generate.mockResolvedValue({ output: { summary: 's', impact: 'neutral', reasoning: 'r' } });
    vi.setSystemTime(T0 + 301_000);
    expect((await call()).status).toBe(200);
  });

  it('no articles → 200, nothing to analyse', async () => {
    company = {};
    expect((await call()).status).toBe(200);
  });

  it('an unknown locale is treated as English and shares its cache', async () => {
    h.generate.mockResolvedValue({ output: { summary: 's', impact: 'neutral', reasoning: 'r' } });
    await call('?locale=en');
    await call('?locale=xx');
    expect(h.generate).toHaveBeenCalledTimes(2); // one per article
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

  it.fails('BUG: the prompt lists a holding whose price is flat on the day', () => {
    const prompt = buildInsightsPrompt({
      strategyName: 'x', strategySlug: 'x', recommendations: {}, newsHeadlines: [], cumulativeReturnPct: 0, locale: 'en',
      allocations: [{ ticker: 'FLAT', weight: 1, assetClass: 'equity' }],
      prices: { FLAT: { price: 100, changePct: 0 } },
    });
    expect(prompt).toContain('- FLAT (100%');
  });
});
