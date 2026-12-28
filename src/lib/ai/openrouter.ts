import 'server-only';
import { createOpenAI } from '@ai-sdk/openai';
import { generateText as aiGenerateText, Output } from 'ai';
import { AiPickError, openRouterFailure } from './errors';
import {
  DEFAULT_FREE_MODELS,
  DEFAULT_WORKERS_AI_MODEL,
  isWorkersAiModel,
  type AiPick,
  type AiPickErrorCode,
} from './models';
import { liveModels } from './site-models';
import { generateWithWorkersAi } from './workers-ai';

const openrouter = (apiKey: string) =>
  createOpenAI({
    baseURL: 'https://openrouter.ai/api/v1',
    apiKey,
    headers: {
      'HTTP-Referer': process.env.NEXT_PUBLIC_APP_URL || 'https://pennyvest.space',
      'X-Title': 'Pennyvest',
    },
  });

export type AiArgs = {
  prompt: string;
  system?: string;
  maxOutputTokens?: number;
  output?: ReturnType<typeof Output.object>;
};

function pickErrorCode(status: number | undefined, ownKey: boolean): AiPickErrorCode {
  if (!ownKey && (status === 401 || status === 402 || status === 403)) return 'site';
  if (status === 401 || status === 403) return 'key';
  if (status === 402) return 'credit';
  if (status === 400 || status === 404) return 'model';
  if (status === 429) return 'busy';
  return 'failed';
}

/** The default's models that OpenRouter still lists. When the list cannot be read: all of them, so the default keeps working. */
async function defaultFreeModels(): Promise<readonly string[]> {
  try {
    const live = await liveModels('openrouter');
    return DEFAULT_FREE_MODELS.filter((id) => live.some((m) => m.id === id));
  } catch (e) {
    console.warn('[openrouter] model list failed, trying the default order unchecked:', e);
    return DEFAULT_FREE_MODELS;
  }
}

/**
 * With a pick: that model only, on the user's key if one came with the request
 * (a Workers AI pick runs on the Worker's binding instead).
 * It never falls over to another model; the user would read an answer they did
 * not ask for. Throws AiPickError.
 *
 * Without: the default free models in order, on the site's key; if one errors
 * (saturated 429, 402/403) the next is tried. A 401 refuses the key itself,
 * so the other models are skipped. Last comes Workers AI, which needs no key,
 * within `workersAiLimit` calls a day. Throws only if all fail: AiPickError
 * with what each provider said, `busy` when those calls are used up.
 */
export async function generateAiText(args: AiArgs, pick?: AiPick, workersAiLimit?: number) {
  if (pick && isWorkersAiModel(pick.model)) {
    try {
      return await generateWithWorkersAi(pick.model, args);
    } catch (e) {
      console.warn(`[workers-ai] picked model ${pick.model} failed:`, e);
      throw e;
    }
  }
  const siteKey = process.env.OPENROUTER_API_KEY;
  const key = pick?.apiKey ?? siteKey ?? '';
  const client = openrouter(key);
  if (pick) {
    try {
      return await aiGenerateText({ ...args, model: client(pick.model) });
    } catch (e) {
      const { status, message } = openRouterFailure(e, key);
      console.warn(`[openrouter] picked model ${pick.model} failed: ${message ?? (e as Error)?.name}`);
      throw new AiPickError(pickErrorCode(status, Boolean(pick.apiKey)), message);
    }
  }
  let said: string | undefined;
  for (const id of siteKey ? await defaultFreeModels() : []) {
    try {
      return await aiGenerateText({ ...args, model: client(id) });
    } catch (e) {
      console.warn(`[openrouter] model ${id} failed, trying next:`, e);
      const { status, message } = openRouterFailure(e, key);
      if (message) said = `OpenRouter: ${message}`;
      if (status === 401) break;
    }
  }
  try {
    return await generateWithWorkersAi(DEFAULT_WORKERS_AI_MODEL, args, workersAiLimit);
  } catch (e) {
    if (!(e instanceof AiPickError)) throw e;
    const all = [said, e.detail && `Cloudflare: ${e.detail}`].filter(Boolean).join(' · ');
    throw new AiPickError(e.code, all || undefined);
  }
}
