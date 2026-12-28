import 'server-only';
import { createOpenAI } from '@ai-sdk/openai';
import { generateText as aiGenerateText, Output } from 'ai';
import { FREE_MODELS, WORKERS_AI_MODELS, isWorkersAiModel, type AiPick, type AiPickErrorCode } from './models';
import { generateWithWorkersAi, WorkersAiBudgetError } from './workers-ai';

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

/** No answer, and why. Carries no upstream detail, so a user's key cannot leak through it. */
export class AiPickError extends Error {
  constructor(readonly code: AiPickErrorCode) {
    super(`no AI answer: ${code}`);
    this.name = 'AiPickError';
  }
}

/** The reason to show for a failed AI call. */
export const aiErrorCode = (e: unknown): AiPickErrorCode => (e instanceof AiPickError ? e.code : 'failed');

function upstreamStatus(e: unknown): number | undefined {
  const err = e as { statusCode?: number; lastError?: { statusCode?: number } } | null;
  return err?.statusCode ?? err?.lastError?.statusCode;
}

function pickErrorCode(status: number | undefined, ownKey: boolean): AiPickErrorCode {
  if (!ownKey && (status === 401 || status === 402 || status === 403)) return 'site';
  if (status === 401 || status === 403) return 'key';
  if (status === 402) return 'credit';
  if (status === 400 || status === 404) return 'model';
  if (status === 429) return 'busy';
  return 'failed';
}

/**
 * With a pick: that model only, on the user's key if one came with the request
 * (a Workers AI pick runs on the Worker's binding instead).
 * It never falls over to another model; the user would read an answer they did
 * not ask for. Throws AiPickError.
 *
 * Without: the free models in order, on the site's key; if one errors (retired
 * 404, saturated 429, 402/403) the next is tried. A 401 refuses the key itself,
 * so the other models are skipped. Last comes Workers AI, which needs no key,
 * within `workersAiLimit` calls a day. Throws only if all fail: AiPickError
 * `busy` when those calls are used up.
 */
export async function generateAiText(args: AiArgs, pick?: AiPick, workersAiLimit?: number) {
  if (pick && isWorkersAiModel(pick.model)) {
    try {
      return await generateWithWorkersAi(pick.model, args);
    } catch (e) {
      console.warn(`[workers-ai] picked model ${pick.model} failed:`, e);
      throw new AiPickError(e instanceof WorkersAiBudgetError ? 'busy' : 'failed');
    }
  }
  const siteKey = process.env.OPENROUTER_API_KEY;
  const client = openrouter(pick?.apiKey ?? siteKey ?? '');
  if (pick) {
    try {
      return await aiGenerateText({ ...args, model: client(pick.model) });
    } catch (e) {
      const status = upstreamStatus(e);
      console.warn(`[openrouter] picked model ${pick.model} failed: status ${status ?? 'none'}, ${(e as Error)?.name}`);
      throw new AiPickError(pickErrorCode(status, Boolean(pick.apiKey)));
    }
  }
  for (const { id } of siteKey ? FREE_MODELS : []) {
    try {
      return await aiGenerateText({ ...args, model: client(id) });
    } catch (e) {
      console.warn(`[openrouter] model ${id} failed, trying next:`, e);
      if (upstreamStatus(e) === 401) break;
    }
  }
  try {
    return await generateWithWorkersAi(WORKERS_AI_MODELS[0].id, args, workersAiLimit);
  } catch (e) {
    throw e instanceof WorkersAiBudgetError ? new AiPickError('busy') : e;
  }
}
