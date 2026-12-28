// Do the live site's default AI answers work? Run by .github/workflows/ai-live-check.yml.
//   node scripts/ai-live-check.mjs [origin]
// Exit 0 = real answers, 1 = at least one is missing. Answers are cached for a
// day: a run costs at most two AI calls (insights, and news with new articles).
const origin = process.argv[2] ?? 'https://pennyvest.space';

const CHECKS = [
  {
    path: '/api/insights/traditional?locale=en',
    answer: ({ data }) => data?.opportunities?.length && data.portfolioNotes?.description && data.opportunities[0].title,
  },
  {
    // A dead AI is a 502 here; 200 without impacts means the fund has no news to analyse.
    path: '/api/news/traditional/impact?locale=en',
    answer: ({ impacts }) => impacts && (Object.values(impacts)[0]?.reasoning ?? 'no articles to analyse'),
  },
];

async function check({ path, answer }) {
  const url = origin + path;
  let problem;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(55_000) });
    const body = await res.text();
    let found;
    try {
      found = res.ok && answer(JSON.parse(body));
    } catch {
      // Not JSON: reported below with the body.
    }
    if (found) return console.log(`OK ${url}: "${found}"`);
    problem = `HTTP ${res.status} ${body.slice(0, 200)}`;
  } catch (e) {
    problem = String(e);
  }
  console.log(`::error title=PennyVest default AI gives no answer::${url} ${problem.replace(/\s+/g, ' ')}`);
  process.exitCode = 1;
}

await Promise.all(CHECKS.map(check));
