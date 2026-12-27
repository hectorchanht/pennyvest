// Which model answers. Shared by the picker (browser) and the AI routes (server).

/**
 * Free-tier OpenRouter models, served with the site's key. The default tries
 * them in this order. OpenRouter rotates its free roster: keep this list
 * current (verified 2026-12-27 against openrouter.ai/api/v1/models).
 */
export const FREE_MODELS = [
  { id: 'z-ai/glm-5.3:free', name: 'GLM 5.3' },
  { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', name: 'Nemotron 3 Ultra' },
  { id: 'google/gemma-4-31b-it:free', name: 'Gemma 4 31B' },
] as const;

/** The user's pick for one request. No pick = the default failover list. */
export interface AiPick {
  model: string;
  /** The user's own OpenRouter key. Lives for this request only: never store, log or cache it. */
  apiKey?: string;
}

/** Why a picked model gave no answer. `site` = the site's own key was refused, nothing the user can check. */
export type AiPickErrorCode = 'site' | 'key' | 'credit' | 'model' | 'busy' | 'failed';

export const AI_KEY_HEADER = 'x-openrouter-key';

// `vendor/model`, optionally `:variant`. No `@`: OpenRouter presets
// (`model@preset/x`) carry the key owner's prompt, and answers are cached per model.
const MODEL_ID = /^~?[a-z0-9][a-z0-9._-]{0,39}\/[a-z0-9][a-z0-9._-]{0,79}(:[a-z0-9-]{1,20})?$/i;
const API_KEY = /^[\x21-\x7e]{8,256}$/;

export const isModelId = (id: string) => MODEL_ID.test(id);
export const isApiKey = (key: string) => API_KEY.test(key);
export const isFreeModel = (id: string) => FREE_MODELS.some((m) => m.id === id);

/**
 * Read the pick from a request. `undefined` = default, `null` = not allowed:
 * without a key only the free list may run, so nobody can spend the site's key
 * on a paid model.
 */
export function readAiPick(req: { url: string; headers: Headers }): AiPick | undefined | null {
  const model = new URL(req.url).searchParams.get('model')?.trim();
  if (!model) return undefined;
  const apiKey = req.headers.get(AI_KEY_HEADER)?.trim();
  if (!apiKey) return isFreeModel(model) ? { model } : null;
  return isModelId(model) && isApiKey(apiKey) ? { model, apiKey } : null;
}

/** Cache-key suffix: one entry per picked model; the default keeps its own entry. */
export const pickCacheSuffix = (pick?: AiPick) => (pick ? `:model=${pick.model}` : '');
