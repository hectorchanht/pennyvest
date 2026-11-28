// Dawn-auth on Neon — the PennyVest passwordless migration, proven against
// the REAL @dawn-studio/auth service functions driving the REAL Neon
// AuthStore adapter over an in-memory SQL fake (tests/fake-sql.ts).
//
// Covered: the full request → verify-code → session round trip; the united
// email shape (code in subject, table-button CTA, code in both parts);
// mutual burn in both directions; single-use; 5-wrong-tries lockout;
// 3-per-10-min request rate limit; and the Neon Auth continuity promise —
// a legacy user's first passwordless sign-in adopts their old user id, so
// questionnaire_results keyed by that id resolve unchanged.

import { describe, expect, it } from 'vitest';
import {
  defineAuth,
  getSessionUser,
  requestMagicLink,
  sessionCookie,
  verifyCode,
  verifyMagicToken,
  type ResolvedAuthConfig,
} from '@dawn-studio/auth';
import { createNeonStore } from '@/lib/auth/store';
import { createFakeDb, type FakeDb } from './fake-sql';

interface SentMail {
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
}

function setup() {
  const db: FakeDb = createFakeDb();
  const sent: SentMail[] = [];
  const cfg: ResolvedAuthConfig = defineAuth({
    appName: 'PennyVest',
    domain: 'pennyvest.space',
    from: 'PennyVest <login@pennyvest.space>',
    resendApiKey: 'test-key',
    cookieName: 'pennyvest_session',
    magicPagePath: '/auth/magic',
    mailer: async (msg) => {
      sent.push(msg);
      return true;
    },
  });
  const store = createNeonStore(db.exec);
  return { db, sent, cfg, store };
}

const IP = '203.0.113.7';

async function requestAndCapture(
  h: ReturnType<typeof setup>,
  email: string,
): Promise<{ code: string; token: string; mail: SentMail }> {
  const before = h.sent.length;
  const result = await requestMagicLink(h.store, h.cfg, {
    email,
    origin: 'https://pennyvest.space',
    ip: IP,
  });
  expect(result).toBe('ok');
  const mail = h.sent[before];
  if (!mail) throw new Error('no mail captured');
  const code = /(\d{6})/.exec(mail.subject)?.[1];
  const token = /token=([0-9a-f]{64})/.exec(mail.text)?.[1];
  if (!code || !token) throw new Error('mail missing code or token');
  return { code, token, mail };
}

describe('passwordless flow (Dawn standard on Neon)', () => {
  it('request → verify-code → session cookie resolves the user', async () => {
    const h = setup();
    const { code } = await requestAndCapture(h, 'new@example.com');

    const verified = await verifyCode(h.store, h.cfg, {
      email: 'new@example.com',
      code,
      ip: IP,
    });
    expect(verified.ok).toBe(true);
    if (!verified.ok) throw new Error('unreachable');
    expect(verified.user.email).toBe('new@example.com');

    const cookiePair = sessionCookie(verified.sessionToken, h.cfg).split(';')[0]!;
    const req = new Request('https://pennyvest.space/api/auth/session', {
      headers: { cookie: cookiePair },
    });
    const user = await getSessionUser(h.store, h.cfg, req);
    expect(user?.email).toBe('new@example.com');
    expect(user?.id).toBe(verified.user.id);
  });

  it('the email is the united template: code-led subject, table button, both parts', async () => {
    const h = setup();
    const { code, mail } = await requestAndCapture(h, 'shape@example.com');
    expect(mail.subject).toBe(`Use code ${code} to sign in to PennyVest`);
    expect(mail.html).toContain('<table'); // bulletproof CTA button, not a bare link
    expect(mail.html).toContain(code);
    // Footer brand line (HTML part escapes the middots as entities).
    expect(mail.html).toContain('PennyVest &middot; Dawn Studio &middot; pennyvest.space');
    expect(mail.text).toContain('PennyVest · Dawn Studio · pennyvest.space');
    expect(mail.text).toContain(code);
    expect(mail.text).toContain('/auth/magic?token=');
    expect(mail.from).toBe('PennyVest <login@pennyvest.space>');
  });

  it('mutual burn: using the LINK kills the code', async () => {
    const h = setup();
    const { code, token } = await requestAndCapture(h, 'burn-link@example.com');
    const viaLink = await verifyMagicToken(h.store, h.cfg, token);
    expect(viaLink.ok).toBe(true);
    const viaCode = await verifyCode(h.store, h.cfg, {
      email: 'burn-link@example.com',
      code,
      ip: IP,
    });
    expect(viaCode.ok).toBe(false);
  });

  it('mutual burn: using the CODE kills the link, and the code is single-use', async () => {
    const h = setup();
    const { code, token } = await requestAndCapture(h, 'burn-code@example.com');
    const first = await verifyCode(h.store, h.cfg, { email: 'burn-code@example.com', code, ip: IP });
    expect(first.ok).toBe(true);
    const second = await verifyCode(h.store, h.cfg, { email: 'burn-code@example.com', code, ip: IP });
    expect(second.ok).toBe(false);
    const viaLink = await verifyMagicToken(h.store, h.cfg, token);
    expect(viaLink.ok).toBe(false);
  });

  it('wrong code is a generic refusal and mints no session', async () => {
    const h = setup();
    const { code } = await requestAndCapture(h, 'wrong@example.com');
    const wrong = code === '000000' ? '111111' : '000000';
    const res = await verifyCode(h.store, h.cfg, { email: 'wrong@example.com', code: wrong, ip: IP });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.result).toBe('invalid-code');
    expect(h.db.sessions.size).toBe(0);
  });

  it('lockout: 5 wrong tries kill the code — even the right code then fails', async () => {
    const h = setup();
    const { code } = await requestAndCapture(h, 'lock@example.com');
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      const res = await verifyCode(h.store, h.cfg, { email: 'lock@example.com', code: wrong, ip: IP });
      expect(res.ok).toBe(false);
    }
    const correct = await verifyCode(h.store, h.cfg, { email: 'lock@example.com', code, ip: IP });
    expect(correct.ok).toBe(false);
    if (!correct.ok) expect(correct.result).toBe('too-many-attempts');
    expect(h.db.sessions.size).toBe(0);
  });

  it('rate limit: the 4th sign-in email inside 10 minutes is refused', async () => {
    const h = setup();
    for (let i = 0; i < 3; i++) {
      const r = await requestMagicLink(h.store, h.cfg, {
        email: 'spam@example.com',
        origin: 'https://pennyvest.space',
        ip: IP,
      });
      expect(r).toBe('ok');
    }
    const fourth = await requestMagicLink(h.store, h.cfg, {
      email: 'spam@example.com',
      origin: 'https://pennyvest.space',
      ip: IP,
    });
    expect(fourth).toBe('rate-limited');
    expect(h.sent).toHaveLength(3);
  });
});

describe('Neon Auth continuity (adoption by email)', () => {
  it('first passwordless sign-in adopts the legacy id — questionnaire data follows', async () => {
    const h = setup();
    // A pre-migration user: legacy id in Neon Auth's tables, and their
    // questionnaire result keyed by that id (exactly the production shape).
    h.db.legacyUsers.set('old@example.com', 'legacy-id-123');
    h.db.questionnaire.set('legacy-id-123', { profile_slug: 'steady-builder' });

    const { code } = await requestAndCapture(h, 'old@example.com');
    const verified = await verifyCode(h.store, h.cfg, {
      email: 'old@example.com',
      code,
      ip: IP,
    });
    expect(verified.ok).toBe(true);
    if (!verified.ok) throw new Error('unreachable');
    expect(verified.user.id).toBe('legacy-id-123');
    // The questionnaire route's lookup (WHERE user_id = session user id)
    // finds the pre-migration row untouched.
    expect(h.db.questionnaire.get(verified.user.id)?.['profile_slug']).toBe('steady-builder');
  });

  it('no legacy account → a fresh UUID user, nothing adopted', async () => {
    const h = setup();
    const { code } = await requestAndCapture(h, 'fresh@example.com');
    const verified = await verifyCode(h.store, h.cfg, {
      email: 'fresh@example.com',
      code,
      ip: IP,
    });
    expect(verified.ok).toBe(true);
    if (!verified.ok) throw new Error('unreachable');
    expect(verified.user.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(verified.user.id).not.toBe('legacy-id-123');
  });
});
