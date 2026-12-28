// AI answers reach a zh-HK reader in Traditional Chinese, whatever the model wrote
// and whatever an older cache entry holds (conv-690). SQL and the AI call are faked.

import { findScriptLeaks } from '@dawn-studio/zh-convert';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createFakeAppDb, type FakeAppDb } from './fake-app-sql';

vi.mock('server-only', () => ({}));
const h = vi.hoisted(() => ({ db: null as unknown, generate: vi.fn() }));
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: async () => ({ env: {} }) }));
vi.mock('@/lib/db', () => ({ get sql() { return (h.db as FakeAppDb).sql; } }));
vi.mock('ai', async (orig) => ({ ...(await orig<typeof import('ai')>()), generateText: h.generate }));
vi.mock('yahoo-finance2', () => import('./fake-yahoo'));

const INSIGHTS = {
  opportunities: [
    {
      title: '比特币机构需求', description: '资金持续流入。', confidence: 7, horizon: '6-12 个月', logic: '风险可控',
      catalysts: ['监管明朗'], risks: ['宏观经济放缓'], actions: [{ ticker: 'BTC', action: 'add' }],
    },
  ],
  portfolioNotes: {
    actionSummary: '持有核心', description: '观望', riskNote: '注意风险', cashNote: '保留现金',
    holdingAdjustments: [{ ticker: 'BTC', action: 'hold', reasoning: '趋势向好' }],
  },
};
const ctx = { params: Promise.resolve({ slug: 'crypto' }) };
const texts = (v: unknown): string[] => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(texts) : []);
const leaks = async (v: unknown) => (await findScriptLeaks(texts(v).join('\n'), 'zh-Hant')).map((l) => l.context);

beforeEach(() => {
  vi.resetModules();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key');
  vi.stubEnv('FINNHUB_API_KEY', 'test-key');
  h.db = createFakeAppDb();
  h.generate.mockReset();
  vi.stubGlobal('fetch', async (raw: string) => {
    const url = new URL(raw);
    if (url.hostname !== 'finnhub.io' || url.pathname.endsWith('/recommendation')) return Response.json([]);
    const now = Math.floor(Date.now() / 1000) - 3600;
    return Response.json([{ id: 1, headline: 'H1', summary: '', source: 'S', url: 'https://n.test/1', image: '', category: '', datetime: now, related: '' }]);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const insights = async (locale: string) => {
  const { GET } = await import('@/app/api/insights/[slug]/route');
  return (await GET(new NextRequest(`https://pennyvest.test/api/insights/crypto?locale=${locale}`), ctx)).json();
};

it('insights: fresh and cached answers are Traditional, tickers and actions unchanged', async () => {
  h.generate.mockResolvedValue({ text: JSON.stringify(INSIGHTS) });
  for (const from of ['model', 'cache']) {
    const { data } = await insights('zh-HK');
    expect(await leaks(data), from).toEqual([]);
    expect(data.opportunities[0]).toMatchObject({ title: '比特幣機構需求', confidence: 7, actions: [{ ticker: 'BTC', action: 'add' }] });
  }
  expect(h.generate).toHaveBeenCalledTimes(1);
});

it('insights: the English page is not converted', async () => {
  h.generate.mockResolvedValue({ text: JSON.stringify(INSIGHTS) });
  expect((await insights('en')).data).toEqual(INSIGHTS);
});

it('news impact: the reasoning is Traditional, fresh and cached', async () => {
  h.generate.mockResolvedValue({ output: { articles: [{ n: 1, impact: 'bullish', reasoning: '资金流入，风险下降' }] } });
  const { GET } = await import('@/app/api/news/[slug]/impact/route');
  for (const from of ['model', 'cache']) {
    const { impacts } = await (await GET(new NextRequest('https://pennyvest.test/api/news/crypto/impact?locale=zh-HK'), ctx)).json();
    expect(Object.values(impacts), from).toEqual([{ impact: 'bullish', reasoning: '資金流入，風險下降' }]);
  }
});
