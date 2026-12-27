import 'server-only';
import { createOpenAI } from '@ai-sdk/openai';
import { generateText as aiGenerateText, Output } from 'ai';
import { FREE_MODELS, type AiPick, type AiPickErrorCode } from './models';

const openrouter = (apiKey: string) =>
  createOpenAI({
    baseURL: 'https://openrouter.ai/api/v1',
    apiKey,
    headers: {
      'HTTP-Referer': process.env.NEXT_PUBLIC_APP_URL || 'https://pennyvest.space',
      'X-Title': 'Pennyvest',
    },
  });

type AiArgs = {
  prompt: string;
  system?: string;
  maxOutputTokens?: number;
  output?: ReturnType<typeof Output.object>;
};

/** The picked model gave no answer. Carries no upstream detail, so a user's key cannot leak through it. */
export class AiPickError extends Error {
  constructor(readonly code: AiPickErrorCode) {
    super(`picked model failed: ${code}`);
    this.name = 'AiPickError';
  }
}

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
 * With a pick: that model only, on the user's key if one came with the request.
 * It never falls over to another model; the user would read an answer they did
 * not ask for. Throws AiPickError.
 *
 * Without: the free models in order, on the site's key; if one errors (retired
 * 404, saturated 429, 402/403) the next is tried. Throws only if all fail.
 */
export async function generateAiText(args: AiArgs, pick?: AiPick) {
  const client = openrouter(pick?.apiKey ?? process.env.OPENROUTER_API_KEY ?? '');
  if (pick) {
    try {
      return await aiGenerateText({ ...args, model: client(pick.model) });
    } catch (e) {
      const status = upstreamStatus(e);
      console.warn(`[openrouter] picked model ${pick.model} failed: status ${status ?? 'none'}, ${(e as Error)?.name}`);
      throw new AiPickError(pickErrorCode(status, Boolean(pick.apiKey)));
    }
  }
  let lastError: unknown = null;
  for (const { id } of FREE_MODELS) {
    try {
      return await aiGenerateText({ ...args, model: client(id) });
    } catch (e) {
      lastError = e;
      console.warn(`[openrouter] model ${id} failed, trying next:`, e);
    }
  }
  throw lastError;
}
