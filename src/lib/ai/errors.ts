import 'server-only';
import { APICallError } from 'ai';
import { providerErrorText, redactKey } from '@dawn-studio/ai-cache';
import type { AiFailure, AiPickErrorCode } from './models';

/** No answer, and why. `detail` = the provider's own words. It goes to the user, so the key must be cut out of it before. */
export class AiPickError extends Error {
  constructor(
    readonly code: AiPickErrorCode,
    readonly detail?: string
  ) {
    super(`no AI answer: ${code}${detail ? ` (${detail})` : ''}`);
    this.name = 'AiPickError';
  }
}

/** The reason to show for a failed AI call. Any other error may hold internals, so its text stays in the log. */
export const aiFailure = (e: unknown): AiFailure =>
  e instanceof AiPickError ? { code: e.code, ...(e.detail && { message: e.detail }) } : { code: 'failed' };

/** The failed answer of an AI route. */
export function aiFailureResponse({ code, detail }: AiPickError): Response {
  return Response.json({ error: 'No AI model answered', code, message: detail }, { status: 502 });
}

/** Status and own words of a failed OpenRouter call, `key` cut out. */
export function openRouterFailure(e: unknown, key?: string): { status?: number; message?: string } {
  const last = (e as { lastError?: unknown } | null)?.lastError ?? e;
  const { statusCode: status, responseBody } = (last ?? {}) as { statusCode?: number; responseBody?: string };
  if (status === undefined) return APICallError.isInstance(last) ? { message: redactKey(last.message, key) } : {};
  let body = responseBody ?? '';
  try {
    // "Provider returned error" says nothing; what the model's host said is in `raw`.
    const raw = (JSON.parse(body) as { error?: { metadata?: { raw?: unknown } } }).error?.metadata?.raw;
    if (typeof raw === 'string' && raw.trim()) body = raw;
  } catch {
    // Not JSON: providerErrorText handles it.
  }
  return { status, message: providerErrorText(body, status, key) };
}
