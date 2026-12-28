import 'server-only';
import { Output } from 'ai';
import { z } from 'zod';
import { aiErrorCode, generateAiText } from './openrouter';
import { canAnswer, pickCacheSuffix, type AiPick, type AiPickErrorCode } from './models';
import { buildSystemPrompt, buildAnalysisPrompt } from './prompts';
import { withCacheMany, TTL } from '@/lib/data/cache';

export interface NewsAnalysis {
  impact: 'bullish' | 'neutral' | 'bearish';
  reasoning: string;
}

/** What one article's cache entry holds. `null`: a failure written before the reason was kept. */
type CachedAnalysis = NewsAnalysis | { failed: AiPickErrorCode } | null;

const isAnalysis = (c: CachedAnalysis | undefined): c is NewsAnalysis => Boolean(c && !('failed' in c));

const BatchSchema = z.object({
  articles: z.array(
    z.object({
      n: z.number().describe('the article number'),
      impact: z.enum(['bullish', 'neutral', 'bearish']),
      reasoning: z.string().describe('one or two short sentences'),
    })
  ),
});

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
  // v2: v1 entries can hold a failure (null) for the full TTL.
  const keyOf = (id: string) => `ai:v2:${id}:${locale}${pickCacheSuffix(pick)}`;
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
              output: Output.object({ schema: BatchSchema }),
              system: buildSystemPrompt(locale),
              prompt: buildAnalysisPrompt(missing, strategyContext),
              maxOutputTokens: 280 * missing.length,
            },
            pick
          );
          for (const { n, impact, reasoning } of (result.output as z.infer<typeof BatchSchema>).articles) {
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
  return { analyses, failed };
}
