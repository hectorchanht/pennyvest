import type { NextRequest } from 'next/server';
import { getStrategyConfig } from '@/lib/strategies';
import { getNewsForStrategy } from '@/lib/data/news';
import { analyzeNewsItem } from '@/lib/ai/analyzer';
import { readAiPick } from '@/lib/ai/models';
import { AiPickError } from '@/lib/ai/openrouter';
import type { NewsImpact } from '@/types/news';

// AI calls can take a while on free-tier models; results are cached per
// article in the DB, so only the first uncached hit pays this cost.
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

    if (!pick && !process.env.OPENROUTER_API_KEY) {
      return Response.json({ impacts: {}, cachedAt: Date.now(), unavailable: true });
    }

    const locale = req.nextUrl.searchParams.get('locale') === 'zh-HK' ? 'zh-HK' : 'en';
    const { articles } = await getNewsForStrategy(strategy, 5);

    const context =
      `${strategy.slug} (${strategy.riskLevel} risk): ` +
      strategy.allocations
        .map((a) => `${a.ticker} ${Math.round(a.weight * 100)}%`)
        .join(', ');

    let pickError: AiPickError | null = null;
    const entries = await Promise.all(
      articles.map(async (a) => {
        const { data } = await analyzeNewsItem(
          {
            uuid: a.id,
            title: a.headline,
            description: a.summary,
            url: a.url,
            source: a.source,
            publishedAt: a.publishedAt,
          },
          context,
          locale,
          pick
        ).catch((e: unknown) => {
          if (!(e instanceof AiPickError)) throw e;
          pickError = e;
          return { data: null };
        });
        return [a.id, data ? { impact: data.impact, reasoning: data.reasoning } : null] as const;
      })
    );

    const impacts: Record<string, { impact: NewsImpact; reasoning: string }> = {};
    for (const [id, v] of entries) {
      if (v) impacts[id] = v;
    }

    // One article failing leaves its badge out; the pick failing on all of them is an error to show.
    if (pickError && Object.keys(impacts).length === 0) throw pickError;

    return Response.json({ impacts, cachedAt: Date.now(), model: pick?.model });
  } catch (error) {
    if (error instanceof AiPickError) {
      return Response.json({ error: 'The picked model did not answer', code: error.code }, { status: 502 });
    }
    console.error('[api/news/impact]', error);
    return Response.json(
      { error: 'Impact analysis temporarily unavailable' },
      { status: 503 }
    );
  }
}
