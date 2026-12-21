// Risk questionnaire: the scoring that decides which portfolio a user is
// shown, and the route that stores it per signed-in user.
//
// `it.fails` + "BUG:" = a confirmed product bug, asserted as it SHOULD behave.
// The suite turns red when the bug is fixed; then change it.fails to it.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { calculateResult, sections } from '@/lib/questionnaire/questions';
import { getProfile } from '@/lib/strategies/profiles';
import { createFakeAppDb, type FakeAppDb } from './fake-app-sql';

const h = vi.hoisted(() => ({ db: null as unknown, user: null as { id: string; email: string } | null }));
vi.mock('@/lib/db', () => ({ get sql() { return (h.db as FakeAppDb).sql; } }));
vi.mock('@/lib/auth/server', () => ({ getSessionUserFromRequest: async () => h.user }));

type Answers = Record<string, number | number[]>;

/** Answer every question with its lowest- or highest-scoring choice. */
function answerAll(pick: 'min' | 'max'): Answers {
  const out: Answers = {};
  for (const q of sections.flatMap((s) => s.questions)) {
    const scores = q.options.map((o) => o.score);
    out[q.id] = q.multiSelect
      ? scores.flatMap((s, i) => (pick === 'max' ? s > 0 : s === 0) ? [i] : [])
      : scores.indexOf(pick === 'max' ? Math.max(...scores) : Math.min(...scores));
  }
  return out;
}

/** Tolerance (weight 0.4, max 35) and goals (0.3, max 35) answers totalling the given raw points. */
function answersFor(points: { tolerance?: number; goals?: number }): Answers {
  const out: Answers = {};
  for (const [id, target] of Object.entries(points)) {
    let left = target;
    for (const q of sections.find((s) => s.id === id)!.questions) {
      const best = q.options
        .map((o, i) => ({ i, score: o.score }))
        .filter((o) => o.score <= left)
        .sort((a, b) => b.score - a.score)[0];
      if (!best || left === 0) continue;
      out[q.id] = best.i;
      left -= best.score;
    }
    expect(left).toBe(0);
  }
  return out;
}

describe('calculateResult', () => {
  it('section weights total 1 and each maxScore equals what its questions can reach', () => {
    expect(sections.reduce((s, x) => s + x.weight, 0)).toBeCloseTo(1, 10);
    const best = calculateResult(answerAll('max'));
    for (const s of best.sectionScores) expect([s.sectionId, s.rawScore]).toEqual([s.sectionId, s.maxScore]);
    expect(best).toMatchObject({ overallScore: 100, riskBand: 'Aggressive', profileSlug: 'aggressive' });
  });

  it('the most cautious answers land on the conservative profile', () => {
    expect(calculateResult(answerAll('min'))).toMatchObject({
      riskBand: 'Very Conservative',
      profileSlug: 'conservative',
    });
  });

  // overall = tolerance/35*40 + goals/35*30, rounded
  it.each([
    [{ tolerance: 22 }, 25, 'Very Conservative', 'conservative'],
    [{ tolerance: 23 }, 26, 'Conservative', 'conservative'],
    [{ tolerance: 35 }, 40, 'Conservative', 'conservative'],
    [{ tolerance: 35, goals: 1 }, 41, 'Balanced', 'balanced'],
    [{ tolerance: 35, goals: 17 }, 55, 'Balanced', 'balanced'],
    [{ tolerance: 35, goals: 19 }, 56, 'Growth', 'aggressive'],
    [{ tolerance: 35, goals: 35 }, 70, 'Growth', 'aggressive'],
  ])('band edge %j → %i %s', (points, overallScore, riskBand, profileSlug) => {
    expect(calculateResult(answersFor(points))).toMatchObject({ overallScore, riskBand, profileSlug });
    expect(getProfile(profileSlug)).toBeDefined();
  });

  it('missing and out-of-range answers score zero, never NaN', () => {
    expect(calculateResult({}).overallScore).toBe(0);
    expect(calculateResult({ c1: 99, c10: [0, 42], t1: -1 }).sectionScores.map((s) => s.rawScore)).toEqual([1, 0, 0]);
  });
});

describe('/api/questionnaire', () => {
  let db: FakeAppDb;
  beforeEach(() => {
    h.db = db = createFakeAppDb();
    h.user = { id: 'user-a', email: 'a@example.com' };
  });
  const route = () => import('@/app/api/questionnaire/route');
  const get = async () => (await route()).GET(new Request('https://pennyvest.test/api/questionnaire'));
  const post = async (body: string) =>
    (await route()).POST(new Request('https://pennyvest.test/api/questionnaire', { method: 'POST', body }));

  it('signed out → 401 on both verbs and nothing is stored', async () => {
    h.user = null;
    expect((await get()).status).toBe(401);
    expect((await post(JSON.stringify({ answers: { c1: 0 } }))).status).toBe(401);
    expect(db.questionnaire.size).toBe(0);
  });

  it('save → read back; a retake replaces the row instead of adding one', async () => {
    expect(await (await get()).json()).toBeNull();
    await post(JSON.stringify({ answers: answerAll('min') }));
    await post(JSON.stringify({ answers: answerAll('max') }));
    expect(db.questionnaire.size).toBe(1);
    expect(await (await get()).json()).toMatchObject({
      answers: answerAll('max'),
      result: { overallScore: 100, riskBand: 'Aggressive', profileSlug: 'aggressive' },
    });
  });

  it('the score is computed on the server — a client-sent result is ignored', async () => {
    const res = await post(JSON.stringify({ answers: {}, result: { overallScore: 100, profileSlug: 'aggressive' } }));
    expect((await res.json()).result).toMatchObject({ overallScore: 0, profileSlug: 'conservative' });
  });

  it("one user never sees or overwrites another user's answers", async () => {
    await post(JSON.stringify({ answers: { c1: 0 } }));
    h.user = { id: 'user-b', email: 'b@example.com' };
    expect(await (await get()).json()).toBeNull();
    await post(JSON.stringify({ answers: { c1: 1 } }));
    h.user = { id: 'user-a', email: 'a@example.com' };
    expect((await (await get()).json()).answers).toEqual({ c1: 0 });
  });

  it('missing or non-object answers → 400', async () => {
    expect((await post('{}')).status).toBe(400);
    expect((await post('{"answers":"x"}')).status).toBe(400);
  });

  it.fails('BUG: malformed JSON → 400, not an unhandled throw', async () => {
    expect((await post('not json')).status).toBe(400);
  });
});
