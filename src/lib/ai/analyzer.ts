import 'server-only';
import { Output } from 'ai';
import { z } from 'zod';
import { aiErrorCode, generateAiText } from './openrouter';
import { canAnswer, pickCacheSuffix, type AiPick, type AiPickErrorCode } from './models';
import { buildSystemPrompt, buildAnalysisPrompt } from './prompts';
import { lockAiAnswer } from './script-lock';
import { withCacheMany, TTL } from '@/lib/data/cache';

export interface NewsAnalysis {
  impact: 'bullish' | 'neutral' | 'bearish';
  reasoning: string;
}

/** What one article's cache entry holds. */
type CachedAnalysis = NewsAnalysis | { failed: AiPickErrorCode };

const isAnalysis = (c: CachedAnalysis | undefined): c is NewsAnalysis => Boolean(c && !('failed' in c));

const EntrySchema = z.object({
  n: z.number().describe('the article number'),
  impact: z.enum(['bullish', 'neutral', 'bearish']),
  reasoning: z.string().describe('one or two short sentences'),
});
type Batch = { articles: z.infer<typeof EntrySchema>[] };

/**
 * Reads the answer entry by entry: one bad entry, or an answer cut off at the
 * token limit, loses that entry and not the whole list.
 */
function batchOutput() {
  const output = Output.object({ schema: z.object({ articles: z.array(EntrySchema) }) });
  output.parseCompleteOutput = async ({ text }): Promise<Batch> => {
    const articles = (text.match(/\{[^{}]*\}/g) ?? []).flatMap((json) => {
      try {
        const entry = EntrySchema.safeParse(JSON.parse(json));
        return entry.success ? [entry.data] : [];
      } catch {
        return [];
      }
    });
    if (articles.length === 0) throw new Error(`no usable entry in: ${text.slice(0, 500)}`);
    return { articles };
  };
  return output;
}

/**
 * One AI call for all articles that have no cache entry; each article keeps its
 * own entry. `failed` says why an article is missing from `analyses`. Default: a
 * failure is remembered for 5 minutes. With a pick: a failure is not cached.
 */
export async function analyzeNews(
  articles: { id: string; title: string; description: string }[],
  strategyContext: string,
  locale: 'en' | 'zh-HK',
  pick?: AiPick
): Promise<{ analyses: Record<string, NewsAnalysis>; failed: AiPickErrorCode | null }> {
  // v3: v2 entries can hold English reasoning under zh-HK.
  const keyOf = (id: string) => `ai:v3:${id}:${locale}${pickCacheSuffix(pick)}`;
  let failed: AiPickErrorCode | null = null;

  const cached = await withCacheMany<CachedAnalysis>(
    articles.map((a) => keyOf(a.id)),
    (entry) => (isAnalysis(entry) ? TTL.aiAnalysis : TTL.aiFailure),
    async (missingKeys) => {
      const missing = articles.filter((a) => missingKeys.includes(keyOf(a.id)));
      const answers = new Map<string, CachedAnalysis>();
      let code: AiPickErrorCode = 'failed'; // also for an article the answer left out
      if (canAnswer(pick, process.env.OPENROUTER_API_KEY)) {
        try {
          const result = await generateAiText(
            {
              output: batchOutput(),
              system: buildSystemPrompt(locale),
              prompt: buildAnalysisPrompt(missing, strategyContext, locale),
              maxOutputTokens: 280 * missing.length,
            },
            pick
          );
          for (const { n, impact, reasoning } of (result.output as Batch).articles) {
            const article = missing[n - 1];
            if (article) answers.set(keyOf(article.id), { impact, reasoning });
          }
        } catch (e) {
          code = aiErrorCode(e);
          console.warn('[analyzer] news analysis failed:', e);
        }
      }
      for (const a of missing) {
        if (answers.has(keyOf(a.id))) continue;
        failed = code;
        if (!pick) answers.set(keyOf(a.id), { failed: code });
      }
      return answers;
    }
  );

  const analyses: Record<string, NewsAnalysis> = {};
  for (const { id } of articles) {
    const entry = cached.get(keyOf(id));
    if (isAnalysis(entry)) analyses[id] = entry;
    else failed ??= entry?.failed ?? 'failed';
  }
  return { analyses: await lockAiAnswer(analyses, locale), failed };
}
