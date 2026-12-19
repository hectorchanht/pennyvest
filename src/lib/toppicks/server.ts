import 'server-only';
import { sql } from '@/lib/db';
import { getAllStrategies } from '@/lib/strategies';
import { memoryStore, tieredStore, type PickStore } from './core';
import type { CryptoEnv } from './crypto';
import { neonPickStore } from './neon-store';

// One store per instance: memory in front of the shared Neon data_cache.
export const pickStore: PickStore = tieredStore(
  memoryStore(),
  neonPickStore(async (text, params) => (await sql.query(text, params)) as Record<string, unknown>[])
);

// Keys come from the runtime env (Vercel env / Worker secrets). Both optional:
// CoinGecko works keyless; CoinCap is skipped (reason "no-key") without one.
export function cryptoEnv(): CryptoEnv {
  const v = (k: string) => {
    const s = process.env[k];
    return s && s !== 'build-dummy' ? s : null;
  };
  return { coingeckoKey: v('COINGECKO_API_KEY'), coincapKey: v('COINCAP_API_KEY') };
}

/** Coin ids the app may ask about: the crypto holdings of its strategies (no open proxy). */
export const CRYPTO_IDS: readonly string[] = [
  ...new Set(
    getAllStrategies().flatMap((s) => s.allocations.filter((a) => a.assetClass === 'crypto').map((a) => a.ticker))
  ),
];

/** `?ids=a,b` filtered to the allowlist; empty/absent → every allowed id. */
export function allowedIds(param: string | null): string[] {
  if (!param) return [...CRYPTO_IDS];
  const asked = param.split(',').map((s) => s.trim().toLowerCase());
  return CRYPTO_IDS.filter((id) => asked.includes(id));
}
