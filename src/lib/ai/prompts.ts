/** Crypto feeds send whole articles (12,000 characters seen). The start carries the news; the rest costs tokens. */
const MAX_ARTICLE_CHARS = 1500;

export function buildSystemPrompt(locale: 'en' | 'zh-HK'): string {
  return `You are a financial news analyst. ${locale === 'zh-HK' ? 'Respond entirely in Traditional Chinese (zh-HK).' : 'Respond in English.'}
You get numbered articles. Judge each one on its own and return exactly one entry per article, with its number as n.
Use only what the article states. Do NOT invent figures, prices, or percentages not in the article.
Assess impact on the provided portfolio allocation. Give the reasoning in one or two short sentences.`;
}

export function buildAnalysisPrompt(
  articles: { title: string; description: string }[],
  strategyContext: string
): string {
  return [
    `Portfolio: ${strategyContext}`,
    ...articles.map(
      (a, i) => `Article ${i + 1} title: ${a.title}\nArticle ${i + 1} content: ${a.description.slice(0, MAX_ARTICLE_CHARS)}`
    ),
  ].join('\n\n');
}
