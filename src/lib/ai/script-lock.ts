import 'server-only';
import { lockScriptSync, warmScript } from '@dawn-studio/zh-convert';

/**
 * The script lock for AI answers (canon conv-690). A model told to write
 * Traditional Chinese still slips into Simplified now and then, so every string
 * of an answer passes here. Call it on what leaves the cache: entries stored
 * before this existed are fixed too. English answers are left alone.
 */
export async function lockAiAnswer<T>(answer: T, locale: string): Promise<T> {
  if (locale !== 'zh-HK') return answer;
  await warmScript('zh-Hant');
  const lock = (v: unknown): unknown => {
    if (typeof v === 'string') return v.split('\n').map((line) => lockScriptSync(line, 'zh-Hant')).join('\n');
    if (Array.isArray(v)) return v.map(lock);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, lock(x)]));
    return v;
  };
  return lock(answer) as T;
}
