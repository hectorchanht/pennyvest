import 'server-only';
import { AiPickError, aiErrorCode, generateAiText } from '@/lib/ai/openrouter';
import { WORKERS_AI_DAILY_CALLS } from '@/lib/ai/workers-ai';
import { canAnswer, pickCacheSuffix, type AiPick, type AiPickErrorCode } from '@/lib/ai/models';
import { buildInsightsPrompt } from '@/lib/ai/insights-prompt';
import { TTL, withCache } from './cache';
import { lockAiAnswer } from '@/lib/ai/script-lock';
import { getRecommendations } from './recommendations';
import { getPricesForStrategy } from './yahoo-finance';
import { getCryptoPrices } from './coingecko';
import { getNewsForStrategy } from './news';
import { getOrCreateTodaySnapshot } from './snapshots';
import type { Strategy } from '@/lib/strategies/types';

export interface OpportunityData {
  title: string;
  description: string;
  confidence: number;
  horizon: string;
  logic: string;
  catalysts: string[];
  risks: string[];
  actions: Array<{ ticker: string; action: 'hold' | 'add' | 'reduce' }>;
}

export interface PortfolioNotesData {
  actionSummary: string;
  description: string;
  holdingAdjustments: Array<{
    ticker: string;
    action: 'hold' | 'add' | 'reduce';
    reasoning: string;
  }>;
  riskNote: string;
  cashNote: string;
}

export interface StrategyInsights {
  opportunities: OpportunityData[];
  portfolioNotes: PortfolioNotesData;
}

/** No answer throws AiPickError. The default's failure is remembered for 5 minutes, a pick's not at all. */
export async function getStrategyInsights(
  strategy: Strategy,
  locale: string,
  pick?: AiPick
): Promise<{ data: StrategyInsights; cachedAt: number }> {
  if (!canAnswer(pick, process.env.OPENROUTER_API_KEY)) throw new AiPickError('failed');
  const { data, cachedAt } = await withCache<StrategyInsights | { failed: AiPickErrorCode } | null>(
    // v4: v3 entries can hold the old "AI unavailable" fallback text.
    `insights:v4:${strategy.slug}:${locale}${pickCacheSuffix(pick)}`,
    (answer) => (answer && !('failed' in answer) ? 86400 : TTL.aiFailure), // 24 hours
    async () => {
      try {
        // Gather all context in parallel
        const nonCryptoTickers = strategy.allocations
          .filter((a) => a.assetClass !== 'crypto')
          .map((a) => a.ticker);

        const [stockPrices, cryptoPrices, recsResult, newsResult, snapshot] = await Promise.all([
          getPricesForStrategy(strategy),
          getCryptoPrices(strategy),
          getRecommendations(nonCryptoTickers),
          getNewsForStrategy(strategy, 5),
          getOrCreateTodaySnapshot(strategy),
        ]);

        const allPrices = { ...stockPrices.data, ...cryptoPrices.data };

        // Build price map for prompt
        const priceMap: Record<string, { price: number; changePct: number }> = {};
        for (const alloc of strategy.allocations) {
          const p = allPrices[alloc.ticker];
          priceMap[alloc.ticker] = {
            price: p?.price ?? 0,
            changePct: p?.change24h ?? 0,
          };
        }

        const prompt = buildInsightsPrompt({
          strategyName: strategy.slug.replace(/-/g, ' '),
          strategySlug: strategy.slug,
          allocations: strategy.allocations,
          prices: priceMap,
          recommendations: recsResult.data,
          newsHeadlines: newsResult.articles.map((a) => a.headline),
          cumulativeReturnPct: snapshot.cumulativeReturnPct,
          locale,
        });

        const { text } = await generateAiText({ prompt }, pick, WORKERS_AI_DAILY_CALLS);

        // Parse JSON from response — handle potential markdown fences
        let jsonStr = text.trim();
        if (jsonStr.startsWith('```')) {
          jsonStr = jsonStr.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
        }
        // Strip <think> tags if present (Qwen sometimes adds these)
        jsonStr = jsonStr.replace(/<think>[\s\S]*?<\/think>/g, '').trim();

        const parsed = JSON.parse(jsonStr) as StrategyInsights;

        // Validate structure
        if (!parsed.opportunities || !parsed.portfolioNotes) {
          console.error('[insights] Invalid AI response structure');
          throw new AiPickError('failed');
        }

        return parsed;
      } catch (e) {
        const failed = aiErrorCode(e);
        if (pick) throw new AiPickError(failed);
        console.error('[insights] AI generation failed:', e);
        return { failed };
      }
    }
  );
  // null: a failure cached before the reason was kept.
  if (!data || 'failed' in data) throw new AiPickError(data?.failed ?? 'failed');
  return { data: await lockAiAnswer(data, locale), cachedAt };
}
