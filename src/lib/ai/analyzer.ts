import 'server-only';
import { Output } from 'ai';
import { z } from 'zod';
import { AiPickError, generateAiText } from './openrouter';
import { canAnswer, pickCacheSuffix, type AiPick } from './models';
import { buildSystemPrompt, buildAnalysisPrompt } from './prompts';
import { withCache, TTL } from '@/lib/data/cache';

export interface NewsAnalysis {
  summary: string;
  impact: 'bullish' | 'neutral' | 'bearish';
  reasoning: string;
}

interface RawNewsItem {
  uuid: string;
  title: string;
  description: string;
  url: string;
  source: string;
  publishedAt: string;
}

const NewsAnalysisSchema = z.object({
  summary: z.string(),
  impact: z.enum(['bullish', 'neutral', 'bearish']),
  reasoning: z.string(),
});

/** Default: a failure is `null`, kept for 5 minutes. With a pick: it throws AiPickError and nothing is cached. */
export async function analyzeNewsItem(
  article: RawNewsItem,
  strategyContext: string,
  locale: 'en' | 'zh-HK',
  pick?: AiPick
): Promise<{ data: NewsAnalysis | null; cachedAt: number }> {
  return withCache<NewsAnalysis | null>(
    // v2: v1 entries can hold a failure (null) for the full TTL.
    `ai:v2:${article.uuid}:${locale}${pickCacheSuffix(pick)}`,
    (data) => (data ? TTL.aiAnalysis : TTL.aiFailure),
    async () => {
      if (!canAnswer(pick, process.env.OPENROUTER_API_KEY)) {
        throw new AiPickError('failed');
      }
      try {
        const result = await generateAiText(
          {
            output: Output.object({ schema: NewsAnalysisSchema }),
            system: buildSystemPrompt(locale),
            prompt: buildAnalysisPrompt(article, strategyContext),
            maxOutputTokens: 280,
          },
          pick
        );
        return result.output as NewsAnalysis;
      } catch (e) {
        if (pick) throw e instanceof AiPickError ? e : new AiPickError('failed');
        console.warn('[analyzer] analyzeNewsItem failed (graceful degradation):', e);
        return null;
      }
    }
  );
}
