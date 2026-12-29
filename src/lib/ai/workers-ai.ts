import 'server-only';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { sql } from '@/lib/db';
import { AiPickError } from './errors';
import { DEFAULT_WORKERS_AI_MODEL } from './models';
import type { AiArgs } from './openrouter';
import { liveModels } from './site-models';
import { MAX_TOKENS } from './workers-ai-price';

// Cloudflare Workers AI, through the Worker's own `AI` binding: no API key.

/**
 * Calls per UTC day, all visitors together. One call costs at most ~125
 * neurons (gpt-oss-20b, MAX_TOKENS out), so a full day stays near 5,000 of the
 * 10,000 free ones the Cloudflare account shares between its apps. A dearer
 * model counts as several calls (workers-ai-price.ts).
 */
export const WORKERS_AI_DAILY_CALLS = 40;
/**
 * What everything except the default insights may use of it. The 12 calls above
 * it cover the default insights once a day (4 funds, 2 languages), with a second
 * call for each zh-HK answer that came back in English.
 */
export const WORKERS_AI_SHARED_CALLS = 28;

/** What one answer of `model` takes from the limit. Not known = everything, except for the default. */
export async function callsFor(model: string, limit: number): Promise<number> {
  const listed = await liveModels('workers-ai').catch(() => []);
  return listed.find((m) => m.id === model)?.calls ?? (model === DEFAULT_WORKERS_AI_MODEL ? 1 : limit);
}

/**
 * Count `calls`. Throws `busy` when they do not fit in `limit` any more (a
 * refused call is not counted), and also when the count cannot be read: no
 * count, no call. Returns the key they were counted under.
 */
async function takeCalls(calls: number, limit: number): Promise<string> {
  if (calls > limit) throw new AiPickError('busy');
  const now = Date.now();
  const key = `budget:workers-ai:${new Date(now).toISOString().slice(0, 10)}`;
  const rows = await sql`
    INSERT INTO data_cache (key, data, cached_at, expires_at)
    VALUES (${key}, ${String(calls)}::jsonb, ${now}, ${now + 2 * 86_400_000})
    ON CONFLICT (key) DO UPDATE SET data = to_jsonb((data_cache.data)::int + ${calls}::int)
    WHERE (data_cache.data)::int + ${calls}::int <= ${limit}
    RETURNING data
  `;
  if (rows.length === 0) throw new AiPickError('busy');
  return key;
}

/** Uncount calls Cloudflare refused to run. A failed refund stays in the log: the visitor must see why the model was refused. */
async function giveBackCalls(calls: number, key: string): Promise<void> {
  try {
    await sql`UPDATE data_cache SET data = to_jsonb((data_cache.data)::int - ${calls}::int) WHERE key = ${key}`;
  } catch (e) {
    console.warn('[workers-ai] could not give the calls back:', e);
  }
}

/** The answer text. Workers AI models reply as `response`, chat completions or Responses output. */
export function answerText(out: unknown): string {
  const r = (out ?? {}) as {
    response?: unknown;
    choices?: { message?: { content?: unknown } }[];
    output?: { type?: string; content?: { type?: string; text?: string }[] }[];
  };
  const fromOutput = (Array.isArray(r.output) ? r.output : [])
    .filter((o) => o.type === 'message')
    .flatMap((o) => o.content ?? [])
    .map((c) => c.text ?? '')
    .join('');
  const text = r.response ?? r.choices?.[0]?.message?.content ?? fromOutput;
  return typeof text === 'string' ? text.trim() : JSON.stringify(text);
}

/**
 * Asks a picked model to think little or not at all: thinking counts in
 * MAX_TOKENS, and glm-4.7-flash used all of it before its answer was complete.
 * Each model reads the parameter it knows. Mistral models refuse the second
 * one and do not think; the default answers well as it is.
 */
const lessThinking = (model: string) =>
  model === DEFAULT_WORKERS_AI_MODEL || model.startsWith('@cf/mistralai/')
    ? {}
    : { reasoning_effort: 'low', chat_template_kwargs: { enable_thinking: false } };

/** The binding's error, e.g. "5018: This account is not allowed to access this model". It holds no key. */
function workersAiError(e: unknown): AiPickError {
  const message = (e instanceof Error ? e.message : String(e)).replace(/\s+/g, ' ').trim().slice(0, 300);
  const code = /\b(4003|5007|5018)\b/.test(message) ? 'model' : /\b(3036|3040|429)\b/.test(message) ? 'busy' : 'failed';
  return new AiPickError(code, message || undefined);
}

/** @throws AiPickError: `busy` without detail = our own daily limit; otherwise the detail is Cloudflare's. */
export async function generateWithWorkersAi(
  model: string,
  args: AiArgs,
  dailyLimit = WORKERS_AI_SHARED_CALLS
): Promise<{ text: string; output: unknown }> {
  const { env } = await getCloudflareContext({ async: true });
  const { AI } = env as { AI?: { run(model: string, input: object): Promise<unknown> } };
  if (!AI) throw new Error('no AI binding');

  let system = args.system ?? '';
  const format = args.output ? await args.output.responseFormat : undefined;
  if (format?.type === 'json') {
    system += `\nReturn ONLY a JSON object, no code fences, matching this JSON schema: ${JSON.stringify(format.schema)}`;
  }

  const calls = await callsFor(model, dailyLimit);
  const countedUnder = await takeCalls(calls, dailyLimit);
  const answer = await AI.run(model, {
    messages: [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: args.prompt }],
    max_tokens: MAX_TOKENS,
    ...lessThinking(model),
  }).catch(async (e: unknown) => {
    const error = workersAiError(e);
    if (error.code === 'model') await giveBackCalls(calls, countedUnder); // refused, so nothing was spent
    throw error;
  });
  const text = answerText(answer);
  if (!text) throw new Error('empty answer');
  if (!args.output) return { text, output: text };

  const json = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  const usage = {} as never; // only used to describe a parse error
  const response = { id: '', modelId: model, timestamp: new Date() };
  return { text, output: await args.output.parseCompleteOutput({ text: json }, { response, usage, finishReason: 'stop' }) };
}
