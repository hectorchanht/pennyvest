'use client';

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { SiteModelList } from './models';

/** `error` = the request itself failed; a provider that failed says so in its own list. */
export interface SiteModels {
  loading: boolean;
  lists: SiteModelList[];
  error?: string;
}

const START: SiteModels = { loading: true, lists: [] };

// One fetch for every picker on the page.
let state = START;
let started = false;
const listeners = new Set<() => void>();

function set(next: SiteModels) {
  state = next;
  for (const l of listeners) l();
}

export async function loadSiteModels(): Promise<void> {
  started = true;
  set({ ...state, loading: true });
  try {
    const res = await fetch('/api/ai-models');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { lists } = (await res.json()) as { lists: SiteModelList[] };
    set({ loading: false, lists });
  } catch (e) {
    set({ loading: false, lists: [], error: e instanceof Error ? e.message : String(e) });
  }
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

export const readSiteModels = () => state;

export function useSiteModels(): SiteModels & { retry: () => void } {
  const current = useSyncExternalStore(subscribe, readSiteModels, () => START);
  useEffect(() => {
    if (!started) void loadSiteModels();
  }, []);
  const retry = useCallback(() => void loadSiteModels(), []);
  return { ...current, retry };
}

/** The provider answered and no longer has this model. */
export const isDropped = (id: string, lists: SiteModelList[]) => {
  const list = lists.find((l) => l.provider === (id.startsWith('@cf/') ? 'workers-ai' : 'openrouter'));
  return Boolean(list && !list.error && !list.models.some((m) => m.id === id));
};
