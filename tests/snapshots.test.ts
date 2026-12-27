// Fund performance: the backfill and daily compounding behind every number on
// a fund page (/api/portfolio, /api/equity), plus the strategy configs that
// weight them. Yahoo, CoinGecko and SQL are faked at the outermost seam.
//
// `it.fails` + "BUG:" = a confirmed product bug, asserted as it SHOULD behave.
// The suite turns red when the bug is fixed; then change it.fails to it.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { getAllStrategies, getStrategyConfig, type Strategy } from '@/lib/strategies';
import { getAllProfiles } from '@/lib/strategies/profiles';
import { createFakeAppDb, type FakeAppDb } from './fake-app-sql';

vi.mock('server-only', () => ({}));
type Quote = { date: Date; close: number | null };
const h = vi.hoisted(() => ({
  db: null as unknown,
  chart: {} as Record<string, { date: Date; close: number | null }[]>,
  quote: {} as Record<string, { price: number; pct: number }>,
  coins: {} as Record<string, [number, number][]>,
}));
vi.mock('@/lib/db', () => ({ get sql() { return (h.db as FakeAppDb).sql; } }));
vi.mock('yahoo-finance2', () => ({
  default: class {
    async chart(ticker: string) {
      if (!h.chart[ticker]) throw new Error('No data found');
      return { quotes: h.chart[ticker] };
    }
    async quote(tickers: string[]) {
      return tickers.flatMap((symbol) => {
        const q = h.quote[symbol];
        return q ? [{ symbol, regularMarketPrice: q.price, regularMarketChangePercent: q.pct }] : [];
      });
    }
  },
}));

const day = (d: string, close: number | null): Quote => ({ date: new Date(`${d}T14:30:00Z`), close });
const fund = (...weights: [string, number, 'equity' | 'crypto'][]): Strategy => ({
  slug: 'test-fund',
  riskLevel: 'low',
  nameKey: 'n',
  rationaleKey: 'r',
  allocations: weights.map(([ticker, weight, assetClass]) => ({ ticker, name: ticker, weight, assetClass })),
});
const TWO = fund(['AAA', 0.6, 'equity'], ['BBB', 0.4, 'equity']);

let db: FakeAppDb;
const at = (iso: string) => vi.setSystemTime(new Date(iso));
const lib = () => import('@/lib/data/snapshots');
const seed = (date: string, cumulative: number, slug = 'test-fund') =>
  db.snapshots.set(`${slug}|${date}`, {
    strategy_slug: slug, date, daily_return_pct: 0, cumulative_return_pct: cumulative, portfolio_value: 0, holdings: {},
  });

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  h.db = db = createFakeAppDb();
  h.chart = {};
  h.quote = {};
  h.coins = {};
  vi.stubGlobal('fetch', async (url: string) => {
    const id = /coins\/([^/]+)\/market_chart/.exec(url)?.[1];
    return id && h.coins[id] ? Response.json({ prices: h.coins[id] }) : new Response('', { status: 503 });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('strategy and profile configs', () => {
  it('weights total 1 and every profile points at real funds', () => {
    for (const s of getAllStrategies()) {
      expect(s.allocations.reduce((t, a) => t + a.weight, 0), s.slug).toBeCloseTo(1, 10);
      expect(new Set(s.allocations.map((a) => a.ticker)).size, s.slug).toBe(s.allocations.length);
    }
    for (const p of getAllProfiles()) {
      expect(Object.values(p.weights).reduce((t, w) => t + w, 0), p.slug).toBeCloseTo(1, 10);
      for (const slug of Object.keys(p.weights)) expect(getStrategyConfig(slug), slug).toBeDefined();
    }
  });
});

describe('daily snapshot', () => {
  it('compounds the weighted move onto the previous day', async () => {
    at('2026-03-03T18:00:00Z');
    seed('2026-03-02', 10);
    h.quote = { AAA: { price: 110, pct: 5 }, BBB: { price: 50, pct: -2.5 } };
    const snap = await (await lib()).getOrCreateTodaySnapshot(TWO);
    // 0.6*5 + 0.4*-2.5 = 2% → 1.10 * 1.02 = 1.122
    expect(snap).toMatchObject({ date: '2026-03-03', dailyReturnPct: 2, cumulativeReturnPct: 12.2, portfolioValue: 1_122_000 });
    expect(snap.holdings).toEqual({ AAA: { price: 110, changePct: 5 }, BBB: { price: 50, changePct: -2.5 } });
  });

  it('a second request the same day returns the stored row, not a second compounding', async () => {
    at('2026-03-03T18:00:00Z');
    seed('2026-03-02', 10);
    h.quote = { AAA: { price: 110, pct: 5 }, BBB: { price: 50, pct: 0 } };
    const { getOrCreateTodaySnapshot } = await lib();
    const first = await getOrCreateTodaySnapshot(TWO);
    h.quote = { AAA: { price: 1, pct: -99 }, BBB: { price: 1, pct: -99 } };
    expect(await getOrCreateTodaySnapshot(TWO)).toEqual(first);
    expect(db.snapshots.size).toBe(2);
  });

  it.fails("BUG: Saturday must not re-apply Friday's move", async () => {
    // Markets are shut, so Yahoo still reports Friday's change percent.
    h.quote = { AAA: { price: 110, pct: 5 }, BBB: { price: 50, pct: 5 } };
    seed('2026-03-05', 0);
    const { getOrCreateTodaySnapshot } = await lib();
    at('2026-03-06T21:30:00Z'); // Friday, after the close
    expect((await getOrCreateTodaySnapshot(TWO)).cumulativeReturnPct).toBe(5);
    at('2026-03-07T12:00:00Z'); // Saturday
    expect((await getOrCreateTodaySnapshot(TWO)).cumulativeReturnPct).toBe(5);
  });
});

describe('backfill from inception', () => {
  const curve = async (strategy: Strategy) => {
    const m = await lib();
    await m.getOrCreateTodaySnapshot(strategy);
    return m.getSnapshotHistory(strategy.slug);
  };

  it('starts at 0%, compounds daily, and drops days before inception', async () => {
    at('2026-01-06T22:00:00Z');
    h.chart = {
      AAA: [day('2025-12-31', 1), day('2026-01-02', 100), day('2026-01-05', 110), day('2026-01-06', 99)],
      BBB: [day('2026-01-02', 50), day('2026-01-05', 50), day('2026-01-06', 50)],
    };
    expect(await curve(TWO)).toEqual([
      { date: '2026-01-02', value: 0 },
      { date: '2026-01-05', value: 6 }, // 0.6 * +10%
      { date: '2026-01-06', value: -0.36 }, // 1.06 * (1 - 0.6 * 10%)
    ]);
  });

  it('one ticker failing to load leaves the rest of the fund working', async () => {
    at('2026-01-05T22:00:00Z');
    h.chart = { AAA: [day('2026-01-02', 100), day('2026-01-05', 110)] };
    expect((await curve(TWO)).at(-1)).toEqual({ date: '2026-01-05', value: 6 });
  });

  it('mixes crypto and stock histories by date', async () => {
    at('2026-01-05T22:00:00Z');
    h.chart = { AAA: [day('2026-01-02', 100), day('2026-01-05', 100)] };
    h.coins = { bitcoin: [[Date.parse('2026-01-02'), 1000], [Date.parse('2026-01-05'), 1200]] };
    expect((await curve(fund(['AAA', 0.5, 'equity'], ['bitcoin', 0.5, 'crypto']))).at(-1)).toEqual({
      date: '2026-01-05', value: 10,
    });
  });

  it.fails('BUG: a null close (Yahoo gap row) must not count as a crash to $0', async () => {
    at('2026-01-07T22:00:00Z');
    const dates = ['2026-01-02', '2026-01-05', '2026-01-06', '2026-01-07'];
    h.chart = {
      AAA: dates.map((d) => day(d, d === '2026-01-06' ? null : 100)),
      BBB: dates.map((d) => day(d, 50)),
    };
    expect((await curve(TWO)).map((p) => p.value)).toEqual([0, 0, 0, 0]);
  });
});

describe('/api/portfolio and /api/equity', () => {
  const call = async (path: 'portfolio' | 'equity', slug: string) => {
    const { GET } = path === 'portfolio'
      ? await import('@/app/api/portfolio/[slug]/route')
      : await import('@/app/api/equity/[slug]/route');
    return GET(new NextRequest(`https://pennyvest.test/api/${path}/${slug}`), { params: Promise.resolve({ slug }) });
  };

  it("serves the fund's stored figures with config weights", async () => {
    at('2026-03-03T18:00:00Z');
    seed('2026-03-02', 10, 'traditional');
    h.quote = { JNJ: { price: 200, pct: 5 } };
    const body = await (await call('portfolio', 'traditional')).json();
    expect(body).toMatchObject({ slug: 'traditional', dailyGainPct: 1, cumulativeReturnPct: 11.1, portfolioValue: 1_111_000 });
    expect(body.holdings).toHaveLength(6);
    expect(body.holdings[0]).toEqual({ ticker: 'JNJ', weight: 0.2, price: 200, dailyChangePct: 5 });
    expect((await (await call('equity', 'traditional')).json()).curve).toEqual([
      { date: '2026-03-02', value: 10 },
      { date: '2026-03-03', value: 11.1 },
    ]);
  });

  it('unknown fund → 404; database outage → 503', async () => {
    expect((await call('portfolio', 'nope')).status).toBe(404);
    expect((await call('equity', 'nope')).status).toBe(404);
    db.down = new Error('db down');
    expect((await call('portfolio', 'traditional')).status).toBe(503);
    expect((await call('equity', 'traditional')).status).toBe(503);
  });

  it.fails('BUG: an Object.prototype name is an unknown fund → 404, not 503', async () => {
    expect((await call('portfolio', 'constructor')).status).toBe(404);
  });
});
