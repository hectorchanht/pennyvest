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
  strategyContext: string,
  locale: 'en' | 'zh-HK'
): string {
  return [
    `Portfolio: ${strategyContext}`,
    ...articles.map(
      (a, i) => `Article ${i + 1} title: ${a.title}\nArticle ${i + 1} content: ${a.description.slice(0, MAX_ARTICLE_CHARS)}`
    ),
    // Last, after the English articles: said only in the system prompt, five of them pull the answer into English.
    locale === 'zh-HK'
      ? '每個 reasoning 必須以繁體中文（香港）書寫，不可用英文句子；公司名稱及股票代號可保留英文。impact 維持 bullish、neutral 或 bearish。'
      : 'Write every reasoning in English.',
  ].join('\n\n');
}
