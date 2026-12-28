'use client';

import { useCallback, useEffect, useState } from 'react';
import type { AiPickErrorCode } from './models';
import { AiRequestError, fetchWithPick, useStoredAiSettings } from './pick-store';

export type AiAnswerStatus = 'loading' | 'ready' | 'error';

/**
 * Fetch an AI route with the user's model, again whenever the pick changes.
 * `path: null` waits. An answer shows only under the pick that produced it, so
 * a slow reply from the previous model never appears as the new one's.
 */
export function useAiAnswer<T>(path: string | null) {
  const stored = useStoredAiSettings();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    id: string;
    data: T | null;
    code: AiPickErrorCode | null;
    detail: string | null;
  } | null>(null);
  const id = path === null || stored === null ? null : `${attempt}\n${path}\n${stored}`;

  useEffect(() => {
    if (id === null || path === null || stored === null) return;
    const abort = new AbortController();
    fetchWithPick<T>(path, stored, abort.signal)
      .then((data) => setResult({ id, data, code: null, detail: null }))
      .catch((e: unknown) => {
        if (abort.signal.aborted) return;
        const { code, detail } = e instanceof AiRequestError ? e : { code: null, detail: null };
        setResult({ id, data: null, code, detail });
      });
    return () => abort.abort();
  }, [id, path, stored]);

  const current = result?.id === id ? result : null;
  const status: AiAnswerStatus = !current ? 'loading' : current.data ? 'ready' : 'error';
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { status, data: current?.data ?? null, code: current?.code ?? null, detail: current?.detail ?? null, retry };
}
