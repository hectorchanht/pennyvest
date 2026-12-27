import type { NextRequest } from 'next/server';
import { getStrategyConfig } from '@/lib/strategies';
import { getStrategyInsights } from '@/lib/data/insights';
import { readAiPick } from '@/lib/ai/models';
import { AiPickError } from '@/lib/ai/openrouter';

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

    const locale = new URL(req.url).searchParams.get('locale') === 'zh-HK' ? 'zh-HK' : 'en';
    const pick = readAiPick(req);
    if (pick === null) return Response.json({ error: 'Model not allowed', code: 'model' }, { status: 400 });
    const result = await getStrategyInsights(strategy, locale, pick);

    return Response.json({ ...result, model: pick?.model });
  } catch (error) {
    if (error instanceof AiPickError) {
      console.error('[api/insights] no AI answer:', error.code);
      return Response.json({ error: 'No AI model answered', code: error.code }, { status: 502 });
    }
    console.error('[api/insights]', error);
    return Response.json(
      { error: 'Insights temporarily unavailable' },
      { status: 503 }
    );
  }
}
