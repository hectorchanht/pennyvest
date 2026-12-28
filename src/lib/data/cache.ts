import 'server-only';
import { sql } from '@/lib/db';

let tableReady = false;
async function ensureCacheTable() {
  if (tableReady) return;
  await sql`
    CREATE TABLE IF NOT EXISTS data_cache (
      key TEXT PRIMARY KEY,
      data JSONB NOT NULL,
      cached_at BIGINT NOT NULL,
      expires_at BIGINT NOT NULL
    )
  `;
  tableReady = true;
}

export async function withCache<T>(
  key: string,
  ttlSeconds: number | ((data: T) => number),
  fn: () => Promise<T>
): Promise<{ data: T; cachedAt: number }> {
  try {
    await ensureCacheTable();
    const now = Date.now();
    const rows = await sql`
      SELECT data, cached_at FROM data_cache
      WHERE key = ${key} AND expires_at > ${now}
    `;
    if (rows.length > 0) {
      return {
        data: rows[0]!.data as T,
        cachedAt: rows[0]!.cached_at as number,
      };
    }
  } catch (e) {
    console.warn('[cache] read failed, fetching fresh:', e);
  }

  const data = await fn();
  const cachedAt = Date.now();
  await store(key, data, cachedAt, typeof ttlSeconds === 'function' ? ttlSeconds(data) : ttlSeconds);
  return { data, cachedAt };
}

/**
 * `withCache` for many keys with one fetch: `fn` gets every key without a live
 * entry, once, and is not called when there is none. A key it leaves out of its
 * answer is not cached.
 */
export async function withCacheMany<T>(
  keys: string[],
  ttlSeconds: (data: T) => number,
  fn: (missing: string[]) => Promise<Map<string, T>>
): Promise<Map<string, T>> {
  const found = new Map<string, T>();
  if (keys.length === 0) return found;
  try {
    await ensureCacheTable();
    const rows = await sql`
      SELECT key, data FROM data_cache
      WHERE key = ANY(${keys}) AND expires_at > ${Date.now()}
    `;
    for (const row of rows) found.set(row.key as string, row.data as T);
  } catch (e) {
    console.warn('[cache] read failed, fetching fresh:', e);
  }

  const missing = keys.filter((key) => !found.has(key));
  if (missing.length === 0) return found;
  const fresh = await fn(missing);
  const cachedAt = Date.now();
  await Promise.all([...fresh].map(([key, data]) => store(key, data, cachedAt, ttlSeconds(data))));
  for (const [key, data] of fresh) found.set(key, data);
  return found;
}

async function store(key: string, data: unknown, cachedAt: number, ttlSeconds: number): Promise<void> {
  const expiresAt = cachedAt + ttlSeconds * 1000;
  try {
    const jsonData = JSON.stringify(data);
    await sql`
      INSERT INTO data_cache (key, data, cached_at, expires_at)
      VALUES (${key}, ${jsonData}::jsonb, ${cachedAt}, ${expiresAt})
      ON CONFLICT (key) DO UPDATE SET
        data = ${jsonData}::jsonb,
        cached_at = ${cachedAt},
        expires_at = ${expiresAt}
    `;
  } catch (e) {
    console.warn('[cache] write failed:', e);
  }
}

export const TTL = {
  prices: 300,      // 5 min
  news: 1800,       // 30 min
  aiAnalysis: 86400, // 24 hr: an article does not change, and AI calls are limited per day
  aiFailure: 300,   // 5 min: a dead AI is asked again soon, not on every view
  equity: 86400,    // 24 hr
} as const;
