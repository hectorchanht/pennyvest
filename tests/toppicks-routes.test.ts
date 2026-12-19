// Route seam: the real Next route handlers (/api/top-picks/crypto,
// /api/top-picks/defi-tvl, /api/prices/[slug]) wired to the real top-picks
// chain, with global fetch faked and Neon swapped for an in-memory executor.
// Removing the getCryptoPrices rewire (back to a throwing CoinGecko call)
// turns the "prices route survives a crypto outage" test red.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('server-only', () => ({}));
const { rows } = vi.hoisted(() => ({ rows: new Map<string, unknown>() }));
vi.mock('@/lib/db', () => {
  const query = async (text: string, p: unknown[]) => {
    if (text.startsWith('SELECT data FROM data_cache')) {
      const r = rows.get(p[0] as string) as { data: unknown; exp: number } | undefined;
      return r && r.exp > (p[1] as number) ? [{ data: r.data }] : [];
    }
    if (text.startsWith('INSERT')) rows.set(p[0] as string, { data: JSON.parse(p[1] as string), exp: p[3] as number });
    return [];
  };
  const sql = Object.assign(async () => [], { query });
  return { sql };
});
// Stocks are not under test here: keep the stock half deterministic.
vi.mock('@/lib/data/yahoo-finance', () => ({
  getPricesForStrategy: async () => ({ data: {}, cachedAt: Date.now() }),
}));

const CG = [
  { id: 'bitcoin', current_price: 47161, price_change_percentage_24h: 4.2 },
  { id: 'ethereum', current_price: 1561, price_change_percentage_24h: 4.7 },
];
let mode: 'up' | 'cg-down' | 'all-down' = 'up';
const seen: string[] = [];

beforeEach(() => {
  vi.resetModules(); // fresh per-instance memory store per test
  rows.clear(); // fresh shared Neon data_cache per test
  seen.length = 0;
  vi.stubGlobal('fetch', async (url: string) => {
    seen.push(url);
    if (mode === 'all-down') throw new TypeError('fetch failed');
    if (url.startsWith('https://api.coingecko.com/')) {
      if (mode === 'cg-down') return new Response('', { status: 503 });
      const ids = new URL(url).searchParams.get('ids')!.split(',');
      return Response.json(CG.filter((c) => ids.includes(c.id)));
    }
    if (url.startsWith('https://coins.llama.fi/prices/')) {
      return Response.json({ coins: { 'coingecko:bitcoin': { price: 47200 }, 'coingecko:ethereum': { price: 1560 } } });
    }
    if (url.startsWith('https://coins.llama.fi/percentage/')) return Response.json({ coins: {} });
    if (url === 'https://api.llama.fi/v2/chains') {
      return Response.json([
        { name: 'Ethereum', gecko_id: 'ethereum', tvl: 33e9 },
        { name: 'Solana', gecko_id: 'solana', tvl: 4e9 },
      ]);
    }
    return new Response('', { status: 404 });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  mode = 'up';
});

const req = (path: string) => new NextRequest(new URL(path, 'https://pennyvest.test'));

describe('/api/top-picks/crypto', () => {
  it('serves allowlisted ids only (no open proxy) from CoinGecko', async () => {
    const { GET } = await import('@/app/api/top-picks/crypto/route');
    const res = await GET(req('/api/top-picks/crypto?ids=bitcoin,dogecoin,../x'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect([body.status, body.source]).toEqual(['fresh', 'coingecko']);
    expect(body.items.map((i: { id: string }) => i.id)).toEqual(['bitcoin']);
    expect(seen[0]).toContain('ids=bitcoin&');
  });

  it('CoinGecko down → DefiLlama (CoinCap skipped without a key)', async () => {
    mode = 'cg-down';
    const { GET } = await import('@/app/api/top-picks/crypto/route');
    const body = await (await GET(req('/api/top-picks/crypto?ids=bitcoin'))).json();
    expect([body.status, body.source, body.items[0].price]).toEqual(['fresh', 'defillama', 47200]);
    expect(seen.some((u) => u.includes('coincap'))).toBe(false);
  });

  it('everything down → 200 fallback, never an error page', async () => {
    mode = 'all-down';
    const { GET } = await import('@/app/api/top-picks/crypto/route');
    const res = await GET(req('/api/top-picks/crypto'));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'fallback', items: [], reason: 'network' });
  });
});

describe('/api/top-picks/defi-tvl', () => {
  it('returns DefiLlama chain TVL for the crypto holdings', async () => {
    const { GET } = await import('@/app/api/top-picks/defi-tvl/route');
    const body = await (await GET(req('/api/top-picks/defi-tvl'))).json();
    expect(body).toMatchObject({ status: 'fresh', source: 'defillama' });
    expect(body.items.map((i: { chain: string }) => i.chain)).toEqual(['Ethereum', 'Solana']);
  });
});

describe('/api/prices/[slug] crypto seam', () => {
  const call = async (slug: string) => {
    const { GET } = await import('@/app/api/prices/[slug]/route');
    return GET(req(`/api/prices/${slug}`), { params: Promise.resolve({ slug }) });
  };

  it('names the crypto source in the response', async () => {
    const body = await (await call('crypto')).json();
    expect(body.prices.bitcoin.price).toBe(47161);
    expect(body.crypto).toEqual({ source: 'coingecko', status: 'fresh' });
  });

  it('survives a total crypto outage (200, stock half intact) instead of 503', async () => {
    mode = 'all-down';
    const res = await call('crypto');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ prices: {}, crypto: { source: null, status: 'fallback' } });
  });

  it('a strategy with no crypto carries no crypto block', async () => {
    const body = await (await call('traditional')).json();
    expect(body.crypto).toBeUndefined();
  });
});
