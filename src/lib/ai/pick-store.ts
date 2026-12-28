'use client';

import { useSyncExternalStore } from 'react';
import { AI_KEY_HEADER, isApiKey, isModelId, isSiteModelId, type AiFailure, type AiPick, type AiPickErrorCode } from './models';

// The model the user picked, kept in this browser only. The key travels in a
// request header with the user's own model and nowhere else.

const STORAGE_KEY = 'pennyvest.ai.v1';
const CHANGED = 'pennyvest-ai-changed';

export type PickMode = 'auto' | 'free' | 'own';

export interface AiSettings {
  mode: PickMode;
  /** The picked free model (mode `free`). */
  free: string;
  /** The user's own OpenRouter model and key (mode `own`), remembered across switches. */
  ownModel: string;
  ownKey: string;
}

/** Fallback when storage is blocked (private mode): the pick lasts for the visit. */
let memory: string | null = null;

/** Stored text → settings. A pick that cannot run (no key) becomes the default; the picker drops a retired model once the live list is in. */
export function parseSettings(raw: string | null): AiSettings {
  let r: Partial<Record<keyof AiSettings, unknown>> = {};
  try {
    r = (raw && JSON.parse(raw)) || {};
  } catch {
    // Unreadable settings = no settings.
  }
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const s: AiSettings = { mode: 'auto', free: text(r.free), ownModel: text(r.ownModel), ownKey: text(r.ownKey) };
  if (r.mode === 'free' && isSiteModelId(s.free)) s.mode = 'free';
  if (r.mode === 'own' && isModelId(s.ownModel) && isApiKey(s.ownKey)) s.mode = 'own';
  return s;
}

export function settingsPick(s: AiSettings): AiPick | undefined {
  if (s.mode === 'free') return { model: s.free };
  if (s.mode === 'own') return { model: s.ownModel, apiKey: s.ownKey };
  return undefined;
}

function read(): string {
  try {
    return window.localStorage.getItem(STORAGE_KEY) ?? memory ?? '';
  } catch {
    return memory ?? '';
  }
}

export function saveAiSettings(s: AiSettings): void {
  memory = JSON.stringify(s);
  try {
    window.localStorage.setItem(STORAGE_KEY, memory);
  } catch {
    // Storage blocked: `memory` holds it.
  }
  window.dispatchEvent(new Event(CHANGED));
}

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGED, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(CHANGED, onChange);
    window.removeEventListener('storage', onChange);
  };
}

/** The stored text (stable to compare and use as an effect dependency); `null` until the browser has read it. */
export const useStoredAiSettings = () => useSyncExternalStore<string | null>(subscribe, read, () => null);

export class AiRequestError extends Error {
  constructor(
    readonly code: AiPickErrorCode | null,
    /** The provider's own words. */
    readonly detail: string | null = null
  ) {
    super(`AI request failed: ${code ?? 'unknown'}`);
  }
}

/** GET an AI route with the user's pick. The key goes in a header: URLs end up in logs and history. */
export async function fetchWithPick<T>(path: string, stored: string, signal: AbortSignal): Promise<T> {
  const pick = settingsPick(parseSettings(stored));
  const url = pick ? `${path}${path.includes('?') ? '&' : '?'}model=${encodeURIComponent(pick.model)}` : path;
  const res = await fetch(url, { signal, headers: pick?.apiKey ? { [AI_KEY_HEADER]: pick.apiKey } : {} });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as Partial<AiFailure> | null;
    throw new AiRequestError(body?.code ?? null, body?.message ?? null);
  }
  return (await res.json()) as T;
}
