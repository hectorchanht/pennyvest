import 'server-only';
import { AiPickError, aiFailure } from '@/lib/ai/errors';
import { generateAiText } from '@/lib/ai/openrouter';
import { callsFor, WORKERS_AI_DAILY_CALLS, WORKERS_AI_SHARED_CALLS } from '@/lib/ai/workers-ai';
import { canAnswer, isWorkersAiModel, pickCacheSuffix, type AiPick, type AiPickErrorCode } from '@/lib/ai/models';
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

/** Reads the JSON out of an answer. Throws when it is not usable. */
function parseInsights(text: string): StrategyInsights {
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
}

/**
 * Only a picked Workers AI model that takes one call is asked again after a
 * broken answer: a dear one would take up to half the shared daily limit, the
 * default's reserve has no room for it, and an OpenRouter key may be the user's own.
 */
const mayRepeat = async (pick?: AiPick) =>
  Boolean(pick && isWorkersAiModel(pick.model) && (await callsFor(pick.model, WORKERS_AI_SHARED_CALLS)) === 1);

/** Do most of the sentences a reader sees hold Chinese? One Chinese title does not make an English answer readable. */
function isChinese({ opportunities, portfolioNotes: n }: StrategyInsights): boolean {
  const sentences = [
    ...opportunities.flatMap((o) => [o.title, o.description, o.logic]),
    n.description,
    n.riskNote,
    n.cashNote,
    ...(n.holdingAdjustments ?? []).map((a) => a.reasoning),
  ].filter(Boolean);
  return sentences.filter((s) => /\p{Script=Han}/u.test(s)).length * 2 > sentences.length;
}

/** No answer throws AiPickError. The default's failure is remembered for 5 minutes, a pick's not at all. */
export async function getStrategyInsights(
  strategy: Strategy,
  locale: string,
  pick?: AiPick
): Promise<{ data: StrategyInsights; cachedAt: number }> {
  if (!canAnswer(pick, process.env.OPENROUTER_API_KEY)) throw new AiPickError('failed');
  const { data, cachedAt } = await withCache<StrategyInsights | { failed: AiPickErrorCode; message?: string } | null>(
    // v5: v4 entries can hold English under zh-HK.
    `insights:v5:${strategy.slug}:${locale}${pickCacheSuffix(pick)}`,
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

        const ask = async (p: string) => (await generateAiText({ prompt: p }, pick, WORKERS_AI_DAILY_CALLS)).text;
        const readable = (a: StrategyInsights) => locale !== 'zh-HK' || isChinese(a);

        // Two calls at most, whatever was wrong with the first answer.
        let retryPrompt = prompt;
        const text = await ask(prompt);
        try {
          const answer = parseInsights(text);
          if (readable(answer)) return answer;
          console.warn('[insights] English answer for zh-HK, asking once more');
          retryPrompt = `${prompt}\n上一次回答用了英文，不獲接納。請以繁體中文重寫所有文字欄位。`;
        } catch (e) {
          if (!(await mayRepeat(pick))) throw e;
          console.warn(`[insights] ${pick?.model} wrote broken JSON (${text.length} characters), asking once more:`, e);
        }
        const second = parseInsights(await ask(retryPrompt));
        if (readable(second)) return second;
        throw new AiPickError('failed');
      } catch (e) {
        const { code, message } = aiFailure(e);
        if (pick) throw new AiPickError(code, message);
        console.error('[insights] AI generation failed:', e);
        return { failed: code, message };
      }
    }
  );
  // null: a failure cached before the reason was kept.
  if (!data || 'failed' in data) throw new AiPickError(data?.failed ?? 'failed', data?.message);
  return { data: await lockAiAnswer(data, locale), cachedAt };
}
