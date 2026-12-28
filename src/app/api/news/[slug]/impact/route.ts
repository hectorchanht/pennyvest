import type { NextRequest } from 'next/server';
import { getStrategyConfig } from '@/lib/strategies';
import { getNewsForStrategy } from '@/lib/data/news';
import { analyzeNews } from '@/lib/ai/analyzer';
import { readAiPick } from '@/lib/ai/models';
import { AiPickError } from '@/lib/ai/openrouter';
import type { NewsImpact } from '@/types/news';

// AI calls can take a while on free-tier models; results are cached per
// article in the DB, and all uncached articles of a fund share one call.
export const maxDuration = 60;

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;

    const strategy = getStrategyConfig(slug);
    if (!strategy) {
      return Response.json({ error: 'Strategy not found' }, { status: 404 });
    }

    const pick = readAiPick(req);
    if (pick === null) return Response.json({ error: 'Model not allowed', code: 'model' }, { status: 400 });

    const locale = req.nextUrl.searchParams.get('locale') === 'zh-HK' ? 'zh-HK' : 'en';
    const { articles } = await getNewsForStrategy(strategy, 5);

    const context =
      `${strategy.slug} (${strategy.riskLevel} risk): ` +
      strategy.allocations
        .map((a) => `${a.ticker} ${Math.round(a.weight * 100)}%`)
        .join(', ');

    const { analyses, failed } = await analyzeNews(
      articles.map((a) => ({ id: a.id, title: a.headline, description: a.summary })),
      context,
      locale,
      pick
    );

    const impacts: Record<string, { impact: NewsImpact; reasoning: string }> = {};
    for (const [id, { impact, reasoning }] of Object.entries(analyses)) impacts[id] = { impact, reasoning };

    // One article failing leaves its badge out; failing on all of them is an error to show.
    if (failed && Object.keys(impacts).length === 0) throw new AiPickError(failed);

    return Response.json({ impacts, cachedAt: Date.now(), model: pick?.model });
  } catch (error) {
    if (error instanceof AiPickError) {
      console.error('[api/news/impact] no AI answer:', error.code);
      return Response.json({ error: 'No AI model answered', code: error.code }, { status: 502 });
    }
    console.error('[api/news/impact]', error);
    return Response.json(
      { error: 'Impact analysis temporarily unavailable' },
      { status: 503 }
    );
  }
}
