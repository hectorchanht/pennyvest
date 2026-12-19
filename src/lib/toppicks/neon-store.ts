// PickStore over the app's existing Neon `data_cache` table (the same table
// src/lib/data/cache.ts uses), so a last-good top-picks copy survives cold
// starts and is shared by every instance. One cache table, not a second one.

import type { PickStore } from './core';

export type SqlExecutor = (text: string, params: unknown[]) => Promise<Record<string, unknown>[]>;

const SCHEMA = `CREATE TABLE IF NOT EXISTS data_cache (
  key TEXT PRIMARY KEY,
  data JSONB NOT NULL,
  cached_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL
)`;

export function neonPickStore(exec: SqlExecutor, now: () => number = Date.now): PickStore {
  let ready: Promise<unknown> | null = null;
  const ensure = () => (ready ??= exec(SCHEMA, []).catch((e) => {
    ready = null; // retry on the next call
    throw e;
  }));
  return {
    async get<V>(key: string) {
      await ensure();
      const rows = await exec('SELECT data FROM data_cache WHERE key = $1 AND expires_at > $2', [
        `toppicks:${key}`,
        now(),
      ]);
      return rows.length ? (rows[0]!.data as V) : null;
    },
    async put<V>(key: string, value: V, ttlSec: number) {
      await ensure();
      const at = now();
      await exec(
        `INSERT INTO data_cache (key, data, cached_at, expires_at)
         VALUES ($1, $2::jsonb, $3, $4)
         ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, cached_at = EXCLUDED.cached_at, expires_at = EXCLUDED.expires_at`,
        [`toppicks:${key}`, JSON.stringify(value), at, at + ttlSec * 1000]
      );
    },
  };
}
