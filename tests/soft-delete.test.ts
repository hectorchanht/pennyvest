// Soft delete (R3, conv-575) on a real Postgres (PGlite): the store's own SQL runs,
// from an empty database and from the pv_auth_users table as it was before deleted_at.
import { PGlite } from '@electric-sql/pglite';
import { defineAuth, getSessionUser, issueSessionForEmail } from '@dawn-studio/auth';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { GET as health } from '@/app/api/health/route';
import { createNeonStore } from '@/lib/auth/store';

const live = vi.hoisted(() => ({ query: null as unknown }));
vi.mock('@/lib/db', () => ({
  sql: { query: (t: string, p: unknown[]) => (live.query as (t: string, p: unknown[]) => unknown)(t, p) },
}));

const OLD_USERS = 'CREATE TABLE pv_auth_users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE)';
const OLD_SESSIONS =
  'CREATE TABLE pv_auth_sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES pv_auth_users(id), expires_at BIGINT NOT NULL)';
const LEGACY = `CREATE SCHEMA neon_auth;
  CREATE TABLE neon_auth.users (id TEXT PRIMARY KEY, email TEXT);
  INSERT INTO neon_auth.users VALUES ('legacy-1', 'a@t.test')`;
const DAY = 86_400_000;
const cfg = defineAuth({ appName: 'T', domain: 't.test', from: 'T <a@t.test>' });

// One instance for the file (starting Postgres takes seconds); open() empties it.
let pg: PGlite;
beforeAll(async () => {
  pg = await PGlite.create();
}, 60_000);
afterAll(() => pg?.close());

async function open(...setup: string[]) {
  await pg.exec('DROP SCHEMA IF EXISTS neon_auth CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  for (const s of setup) await pg.exec(s);
  return createNeonStore(
    async (text, params) => (await pg.query<Record<string, unknown>>(text, params)).rows,
  );
}
const softDelete = (id: string) =>
  pg.query('UPDATE pv_auth_users SET deleted_at = $1 WHERE id = $2', [Date.now(), id]);
const bearer = (token: string) =>
  new Request('https://t.test/', { headers: { authorization: `Bearer ${token}` } });

describe.each([
  ['new database', []],
  ['database from before deleted_at', [OLD_USERS]],
])('soft delete: %s', (_name, setup) => {
  it('a deleted user loses the session and is not found by email', async () => {
    const store = await open(...setup);
    const { user, token } = await issueSessionForEmail(store, 'a@t.test', DAY);
    expect(await getSessionUser(store, cfg, bearer(token))).toMatchObject({ id: user.id });
    await softDelete(user.id);
    expect(await getSessionUser(store, cfg, bearer(token))).toBeNull();
    expect(await store.findUserByEmail('a@t.test')).toBeNull();
  });

  it('signing in again opens a new account; the old row stays recoverable', async () => {
    const store = await open(...setup);
    const old = await issueSessionForEmail(store, 'a@t.test', DAY);
    await softDelete(old.user.id);
    const fresh = await issueSessionForEmail(store, 'a@t.test', DAY);
    expect(fresh.user.id).not.toBe(old.user.id);
    expect(await getSessionUser(store, cfg, bearer(fresh.token))).toMatchObject({ id: fresh.user.id });
    expect(await getSessionUser(store, cfg, bearer(old.token))).toBeNull();
    const { rows } = await pg.query<{ email: string; deleted_at: unknown }>(
      'SELECT email, deleted_at FROM pv_auth_users WHERE id = $1',
      [old.user.id],
    );
    expect(rows[0]!.email).toBe(`deleted:${old.user.id}:a@t.test`);
    expect(Number(rows[0]!.deleted_at)).toBeGreaterThan(0);
  });
});

describe('soft delete: accounts from before the migration', () => {
  it('existing users and sessions survive the new column', async () => {
    const store = await open(OLD_USERS, `INSERT INTO pv_auth_users VALUES ('u1', 'a@t.test')`);
    const { user, token } = await issueSessionForEmail(store, 'a@t.test', DAY);
    expect(user.id).toBe('u1');
    expect(await getSessionUser(store, cfg, bearer(token))).toMatchObject({ id: 'u1' });
  });

  it('a legacy Neon Auth id is adopted once, never again after a delete', async () => {
    const store = await open(LEGACY);
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const { user } = await issueSessionForEmail(store, 'a@t.test', DAY);
      ids.push(user.id);
      await softDelete(user.id);
    }
    expect(ids[0]).toBe('legacy-1');
    expect(new Set(ids).size).toBe(3);
  });
});

describe('sliding sessions (dawn-auth 0.5.0)', () => {
  const T0 = Date.UTC(2027, 0, 1);
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a session from before the column slides on use, up to 180 days from sign-in', async () => {
    vi.useFakeTimers({ now: T0, toFake: ['Date'] });
    const token = 'a'.repeat(64);
    const store = await open(
      OLD_USERS,
      OLD_SESSIONS,
      `INSERT INTO pv_auth_users VALUES ('u1', 'a@t.test');
       INSERT INTO pv_auth_sessions VALUES (encode(sha256('session:${token}'), 'hex'), 'u1', ${T0 + 30 * DAY})`,
    );
    const at = (day: number) => {
      vi.setSystemTime(T0 + day * DAY);
      return getSessionUser(store, cfg, bearer(token));
    };
    for (const day of [20, 45, 70, 95, 120, 145, 170, 179]) expect(await at(day), `day ${day}`).toMatchObject({ id: 'u1' });
    expect(await at(180)).toBeNull();
  });

  it('an unused session ends on day 30', async () => {
    vi.useFakeTimers({ now: T0, toFake: ['Date'] });
    const store = await open();
    const { token } = await issueSessionForEmail(store, 'a@t.test', cfg.sessionTtlMs);
    vi.setSystemTime(T0 + 30 * DAY);
    expect(await getSessionUser(store, cfg, bearer(token))).toBeNull();
  });
});

describe('/api/health, the deploy gate', () => {
  // In this order: the app-wide store runs its schema once per process, on first use.
  it('migrates an old database and reports the column; 503 when it is missing or unreachable', async () => {
    await open(OLD_USERS, OLD_SESSIONS);
    live.query = async (t: string, p: unknown[]) => (await pg.query(t, p)).rows;
    const up = await health();
    expect(up.status).toBe(200);
    expect(await up.text()).toBe('{"ok":true,"pv_auth_users":{"deleted_at":"bigint"},"pv_auth_sessions":{"created_at":"bigint"}}');

    await pg.exec('ALTER TABLE pv_auth_users DROP COLUMN deleted_at');
    expect((await health()).status).toBe(503);
    live.query = async () => {
      throw new Error('connection refused');
    };
    const down = await health();
    expect(down.status).toBe(503);
    expect(await down.json()).toEqual({ ok: false, pv_auth_users: { deleted_at: null }, pv_auth_sessions: { created_at: null } });
  });
});
