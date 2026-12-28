// HTTP seam of sign-in: the real /api/auth/* handlers over the real
// @dawn-studio/auth service and Neon adapter. Only SQL and the outbound
// Resend call are faked. tests/auth.test.ts covers the service itself.
//
// `it.fails` + "BUG:" = a confirmed product bug, asserted as it SHOULD behave.
// The suite turns red when the bug is fixed; then change it.fails to it.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNeonStore, type SqlExecutor } from '@/lib/auth/store';
import { createFakeDb, type FakeDb } from './fake-sql';

const h = vi.hoisted(() => ({ exec: null as unknown }));
vi.mock('@/lib/db', () => ({
  sql: { query: (text: string, params: unknown[]) => (h.exec as SqlExecutor)(text, params) },
}));

let db: FakeDb;
let mails: { to: unknown; subject: string; text: string }[];
let resendUp: boolean;

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('RESEND_API_KEY', 'test-key');
  db = createFakeDb();
  h.exec = db.exec;
  mails = [];
  resendUp = true;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    expect(url).toBe('https://api.resend.com/emails');
    if (!resendUp) return new Response('', { status: 500 });
    mails.push(JSON.parse(String(init.body)));
    return Response.json({ id: 'm1' });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const ORIGIN = 'https://pennyvest.test';
const EMAIL = 'penny@example.com';
type Handler = (r: Request) => Promise<Response>;
const send = (handler: Handler, body: unknown, cookie?: string) =>
  handler(
    new Request(`${ORIGIN}/api/auth/x`, {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
      headers: cookie ? { cookie } : {},
    }),
  );
const magicLink = async (body: unknown) => send((await import('@/app/api/auth/magic-link/route')).POST, body);
const verifyCode = async (body: unknown) => send((await import('@/app/api/auth/verify-code/route')).POST, body);
const verifyLink = async (body: unknown) => send((await import('@/app/api/auth/verify/route')).POST, body);
const logout = async (cookie?: string) => send((await import('@/app/api/auth/logout/route')).POST, {}, cookie);
const session = async (cookie?: string) => {
  const { GET } = await import('@/app/api/auth/session/route');
  return (await GET(new Request(`${ORIGIN}/api/auth/session`, { headers: cookie ? { cookie } : {} }))).json();
};
const codeIn = (m: (typeof mails)[number]) => /(\d{6})/.exec(m.subject)![1]!;
const tokenIn = (m: (typeof mails)[number]) => /token=([0-9a-f]{64})/.exec(m.text)![1]!;
const cookieOf = (res: Response) => res.headers.get('set-cookie')!.split(';')[0]!;

describe('sign-in over HTTP', () => {
  it('code: request → verify → session → logout kills the session on the server', async () => {
    expect((await magicLink({ email: EMAIL })).status).toBe(200);
    const res = await verifyCode({ email: EMAIL, code: codeIn(mails[0]!) });
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toMatch(/^pennyvest_session=.+HttpOnly/i);

    const cookie = cookieOf(res);
    expect((await session(cookie)).user.email).toBe(EMAIL);

    const out = await logout(cookie);
    expect(out.status).toBe(200);
    expect(cookieOf(out)).toBe('pennyvest_session=');
    expect(await session(cookie)).toEqual({ user: null }); // the old cookie is dead
  });

  it('link: the emailed token signs in once, then 401', async () => {
    await magicLink({ email: EMAIL });
    const token = tokenIn(mails[0]!);
    const res = await verifyLink({ token });
    expect(res.status).toBe(200);
    expect((await session(cookieOf(res))).user.email).toBe(EMAIL);
    const again = await verifyLink({ token });
    expect(again.status).toBe(401);
    expect(again.headers.get('set-cookie')).toBeNull();
  });

  it('the boot probe renews the browser cookie, and sends none when signed out', async () => {
    await magicLink({ email: EMAIL });
    const cookie = cookieOf(await verifyCode({ email: EMAIL, code: codeIn(mails[0]!) }));
    const { GET } = await import('@/app/api/auth/session/route');
    const probe = (headers: HeadersInit) => GET(new Request(`${ORIGIN}/api/auth/session`, { headers }));
    const renewed = (await probe({ cookie })).headers.get('set-cookie');
    expect(renewed).toContain(cookie);
    expect(Number(/Max-Age=(\d+)/.exec(renewed!)![1])).toBeGreaterThan(29 * 86_400);
    expect((await probe({})).headers.get('set-cookie')).toBeNull();
  });

  it('no cookie or a forged cookie → no user; logout without a session still 200', async () => {
    expect(await session()).toEqual({ user: null });
    expect(await session('pennyvest_session=forged')).toEqual({ user: null });
    expect((await logout()).status).toBe(200);
  });
});

describe('refusals map to the documented status + err', () => {
  const outcome = async (res: Response) => [res.status, (await res.json()).err];

  it('magic-link: invalid email, malformed body, 4th request, provider failure', async () => {
    expect(await outcome(await magicLink({ email: 'nope' }))).toEqual([400, 'invalid-email']);
    expect(await outcome(await magicLink({ email: 7 }))).toEqual([400, 'invalid-email']);
    expect(await outcome(await magicLink('not json'))).toEqual([400, 'invalid-email']);
    resendUp = false;
    expect(await outcome(await magicLink({ email: 'other@example.com' }))).toEqual([502, 'send-failed']);
    resendUp = true;
    for (let i = 0; i < 3; i++) expect((await magicLink({ email: EMAIL })).status).toBe(200);
    expect(await outcome(await magicLink({ email: EMAIL }))).toEqual([429, 'rate-limited']);
  });

  it('magic-link without a mail key fails closed and mints no token', async () => {
    vi.stubEnv('RESEND_API_KEY', '');
    expect(await outcome(await magicLink({ email: EMAIL }))).toEqual([503, 'not-configured']);
    expect(db.magicTokens.size).toBe(0);
  });

  it('verify-code: malformed, wrong, then locked out — never a cookie', async () => {
    expect((await verifyCode('not json')).status).toBe(400);
    await magicLink({ email: EMAIL });
    const code = codeIn(mails[0]!);
    const wrong = code === '000000' ? '111111' : '000000';
    expect(await outcome(await verifyCode({ email: EMAIL, code: wrong }))).toEqual([401, 'invalid-code']);
    for (let i = 0; i < 4; i++) await verifyCode({ email: EMAIL, code: wrong });
    const res = await verifyCode({ email: EMAIL, code });
    expect(res.status).toBe(401);
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(db.sessions.size).toBe(0);
  });

  it('verify: malformed body and unknown token', async () => {
    expect(await outcome(await verifyLink('not json'))).toEqual([400, 'invalid-token']);
    expect(await outcome(await verifyLink({ token: 'f'.repeat(64) }))).toEqual([401, 'invalid-token']);
    expect(await outcome(await verifyLink({}))).toEqual([401, 'invalid-token']);
  });
});

describe('Neon auth store', () => {
  it.fails('BUG: recovers after one failed schema call (a DB blip must not disable sign-in)', async () => {
    let blip = true;
    const store = createNeonStore(async (text, params) => {
      if (blip) {
        blip = false;
        throw new Error('connection reset');
      }
      return db.exec(text, params);
    });
    await expect(store.findUserByEmail(EMAIL)).rejects.toThrow('connection reset');
    await expect(store.findUserByEmail(EMAIL)).resolves.toBeNull();
  });
});
