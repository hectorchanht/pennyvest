// Which model answers. Shared by the picker (browser) and the AI routes (server).

// The lists a visitor picks from come live from the providers (site-models.ts).
// The names below are only the default's order.

/** OpenRouter models the default tries, best first, skipping any OpenRouter no longer lists. Free ones only: they run on the site's key. */
export const DEFAULT_FREE_MODELS = [
  'z-ai/glm-5.3:free',
  'nvidia/nemotron-3-ultra-550b-a55b:free',
  'google/gemma-4-31b-it:free',
] as const;

/** Where the default ends when no OpenRouter model answers. Runs on the site's Cloudflare account within a daily limit. */
export const DEFAULT_WORKERS_AI_MODEL = '@cf/openai/gpt-oss-20b';

export type SiteProvider = 'openrouter' | 'workers-ai';

export interface SiteModel {
  id: string;
  name: string;
}

/** What GET /api/ai-models answers per provider. With `error` (the provider's own words) there are no models. */
export interface SiteModelList {
  provider: SiteProvider;
  models: SiteModel[];
  error?: string;
}

/** The user's pick for one request. No pick = the default failover list. */
export interface AiPick {
  model: string;
  /** The user's own OpenRouter key. Lives for this request only: never store, log or cache it. */
  apiKey?: string;
}

/**
 * Why a picked model gave no answer. `site` = the site's own key was refused, nothing the user can check.
 * `list` = the provider's model list could not be read, so the pick could not be checked.
 */
export type AiPickErrorCode = 'site' | 'key' | 'credit' | 'model' | 'busy' | 'list' | 'failed';

/** Why there is no AI answer. `message` = the provider's own words, without any key; missing when the provider said nothing. */
export interface AiFailure {
  code: AiPickErrorCode;
  message?: string;
}

export const AI_KEY_HEADER = 'x-openrouter-key';

// `vendor/model`, optionally `:variant`. No `@`: OpenRouter presets
// (`model@preset/x`) carry the key owner's prompt, and answers are cached per model.
const MODEL_ID = /^~?[a-z0-9][a-z0-9._-]{0,39}\/[a-z0-9][a-z0-9._-]{0,79}(:[a-z0-9-]{1,20})?$/i;
const API_KEY = /^[\x21-\x7e]{8,256}$/;

export const isModelId = (id: string) => MODEL_ID.test(id);
export const isApiKey = (key: string) => API_KEY.test(key);
export const isWorkersAiModel = (id: string) => /^@cf\/[\w.-]{1,60}\/[\w.:-]{1,100}$/.test(id);
/** OpenRouter charges nothing for a `:free` id. A zero token price alone is not enough: some of those bill per request. */
export const isFreeId = (id: string) => isModelId(id) && id.endsWith(':free');
/** An id that may run without the user's key, once the provider's live list has it. */
export const isSiteModelId = (id: string) => isFreeId(id) || isWorkersAiModel(id);

/** Can this request reach a model at all? A picked OpenRouter model needs a key; the default can end on Workers AI. */
export const canAnswer = (pick: AiPick | undefined, siteKey: string | undefined) =>
  Boolean(!pick || pick.apiKey || siteKey || isWorkersAiModel(pick.model));

/** Cache-key suffix: one entry per picked model; the default keeps its own entry. */
export const pickCacheSuffix = (pick?: AiPick) => (pick ? `:model=${pick.model}` : '');
