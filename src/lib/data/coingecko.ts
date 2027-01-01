import 'server-only';
import type { PriceData } from '@/types/prices';
import type { Strategy } from '@/lib/strategies/types';
import type { PickStatus } from '@/lib/toppicks/core';
import { cryptoQuotes } from '@/lib/toppicks/crypto';
import { cryptoEnv, pickStore } from '@/lib/toppicks/server';

/**
 * Live prices for a strategy's crypto holdings through the shared top-picks
 * chain (CoinGecko → CoinCap when keyed → DefiLlama → last-good copy).
 * Never throws: an all-sources outage yields empty data with status
 * "fallback", so the stock half of /api/prices still answers.
 */
export async function getCryptoPrices(
  strategy: Strategy
): Promise<{ data: Record<string, PriceData>; cachedAt: number; source: string | null; status: PickStatus | null }> {
  const ids = strategy.allocations.filter((a) => a.assetClass === 'crypto').map((a) => a.ticker);
  if (ids.length === 0) return { data: {}, cachedAt: Date.now(), source: null, status: null };

  const pick = await cryptoQuotes(ids, { store: pickStore, env: cryptoEnv() });
  const data: Record<string, PriceData> = {};
  for (const q of pick.items) {
    data[q.id] = { ticker: q.id, price: q.price, change24h: q.change24h, currency: 'USD' };
  }
  return {
    data,
    cachedAt: pick.fetchedAt ? Date.parse(pick.fetchedAt) : Date.now(),
    source: pick.items.length ? pick.source : null,
    status: pick.status,
  };
}
