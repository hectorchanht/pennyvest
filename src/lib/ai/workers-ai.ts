import 'server-only';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { sql } from '@/lib/db';
import type { AiArgs } from './openrouter';

// Cloudflare Workers AI, through the Worker's own `AI` binding: no API key.

/**
 * Calls per UTC day, all visitors together. One call costs at most ~125
 * neurons (gpt-oss-20b, MAX_TOKENS out), so a full day stays near 5,000 of the
 * 10,000 free ones the Cloudflare account shares between its apps.
 */
export const WORKERS_AI_DAILY_CALLS = 40;
/**
 * What everything except the default insights may use of it. The 12 calls above
 * it cover the default insights once a day (4 funds, 2 languages), with a second
 * call for each zh-HK answer that came back in English.
 */
export const WORKERS_AI_SHARED_CALLS = 28;
/** Includes the model's reasoning tokens, so callers' smaller limits do not apply. Has to fit five news analyses. */
const MAX_TOKENS = 3000;

/** Today's calls are used up. */
export class WorkersAiBudgetError extends Error {
  constructor() {
    super('Workers AI daily call limit reached');
    this.name = 'WorkersAiBudgetError';
  }
}

/**
 * Count this call. Throws when `limit` is reached (a refused call is not
 * counted), or when the count cannot be read: no count, no call.
 */
async function takeCall(limit: number): Promise<void> {
  const now = Date.now();
  const day = new Date(now).toISOString().slice(0, 10);
  const rows = await sql`
    INSERT INTO data_cache (key, data, cached_at, expires_at)
    VALUES (${`budget:workers-ai:${day}`}, '1'::jsonb, ${now}, ${now + 2 * 86_400_000})
    ON CONFLICT (key) DO UPDATE SET data = to_jsonb((data_cache.data)::int + 1)
    WHERE (data_cache.data)::int < ${limit}
    RETURNING data
  `;
  if (rows.length === 0) throw new WorkersAiBudgetError();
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

  await takeCall(dailyLimit);
  const text = answerText(
    await AI.run(model, {
      messages: [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: args.prompt }],
      max_tokens: MAX_TOKENS,
    })
  );
  if (!text) throw new Error('empty answer');
  if (!args.output) return { text, output: text };

  const json = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  const usage = {} as never; // only used to describe a parse error
  const response = { id: '', modelId: model, timestamp: new Date() };
  return { text, output: await args.output.parseCompleteOutput({ text: json }, { response, usage, finishReason: 'stop' }) };
}
