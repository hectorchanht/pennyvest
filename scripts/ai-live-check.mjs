// Does the live site's default AI answer? Run by .github/workflows/ai-live-check.yml.
//   node scripts/ai-live-check.mjs [origin]
// Exit 0 = a real answer, 1 = none. Answers are cached for a day, so a check costs at most one AI call a day.
const origin = process.argv[2] ?? 'https://pennyvest.space';
const url = `${origin}/api/insights/traditional?locale=en`;

let problem;
try {
  const res = await fetch(url, { signal: AbortSignal.timeout(55_000) });
  const body = await res.text();
  let data;
  try {
    data = JSON.parse(body).data;
  } catch {
    // Not JSON: reported below with the body.
  }
  if (!res.ok || !data?.opportunities?.length || !data.portfolioNotes?.description) {
    problem = `HTTP ${res.status} ${body.slice(0, 200)}`;
  } else {
    console.log(`OK ${url}: "${data.opportunities[0].title}"`);
  }
} catch (e) {
  problem = String(e);
}
if (problem) {
  console.log(`::error title=PennyVest default AI gives no answer::${url} ${problem.replace(/\s+/g, ' ')}`);
  process.exitCode = 1;
}
