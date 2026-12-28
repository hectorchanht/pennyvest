// PennyVest — Neon Postgres implementation of @dawn-studio/auth's AuthStore.
//
// The lib's service layer (requestMagicLink / verifyCode / verifyMagicToken /
// sessions) is backend-agnostic: it takes an AuthStore as its first argument.
// The lib ships createD1Store(); PennyVest's data lives in Neon Postgres, so
// this adapter implements the SAME interface over the app's Neon serverless
// driver, with the lib's schema.sql translated to Postgres. Table names are
// prefixed `pv_auth_` so they can never collide with app tables
// (questionnaire_results, data_cache, …) or Neon Auth's own `neon_auth`
// schema.
//
// USER CONTINUITY (Neon Auth retirement): app data keys on the auth user id
// (questionnaire_results.user_id = the old Neon Auth user id). When a user is
// created here for an email that already has a legacy Neon Auth account,
// createUser ADOPTS the legacy id (looked up by email in Neon Auth's tables),
// so the first passwordless sign-in lands on the very same profile/data.
// The lookup is defensive: each candidate table is tried in its own
// try/catch — a missing table just falls through to a fresh UUID, which is
// exactly the pre-migration behaviour, never a sign-in failure.
//
// SOFT DELETE: a user with deleted_at set is invisible to sign-in and session
// reads. Signing in again with that address opens a new, empty account: the old
// row keeps its id (so its data stays recoverable) and its email is renamed to
// 'deleted:<id>:<email>', as @dawn-studio/auth's D1 store does. A legacy id is
// therefore adopted once only; the deleted row still owns it.

import type { AccountUser, AuthStore, MagicTokenRow, SessionRecord } from '@dawn-studio/auth';
import { sql } from '@/lib/db';

/** Parameterised-query executor — the seam the tests drive with a fake. */
export type SqlExecutor = (
  text: string,
  params: unknown[],
) => Promise<Record<string, unknown>[]>;

/** Production executor: the app's Neon serverless driver in query mode. */
export const neonExecutor: SqlExecutor = async (text, params) =>
  (await sql.query(text, params as unknown[])) as Record<string, unknown>[];

const SCHEMA: string[] = [
  `CREATE TABLE IF NOT EXISTS pv_auth_users (
     id TEXT PRIMARY KEY,
     email TEXT NOT NULL UNIQUE,
     deleted_at BIGINT
   )`,
  // Databases from before soft delete (R3, conv-575). Epoch ms; NULL = live.
  `ALTER TABLE pv_auth_users ADD COLUMN IF NOT EXISTS deleted_at BIGINT`,
  `CREATE TABLE IF NOT EXISTS pv_auth_magic_tokens (
     token_hash TEXT PRIMARY KEY,
     email TEXT NOT NULL,
     expires_at BIGINT NOT NULL,
     used INTEGER NOT NULL DEFAULT 0,
     scheme TEXT,
     code_hash TEXT,
     code_attempts INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE INDEX IF NOT EXISTS idx_pv_auth_magic_tokens_email ON pv_auth_magic_tokens(email)`,
  `CREATE TABLE IF NOT EXISTS pv_auth_sessions (
     token_hash TEXT PRIMARY KEY,
     user_id TEXT NOT NULL REFERENCES pv_auth_users(id),
     expires_at BIGINT NOT NULL,
     created_at BIGINT
   )`,
  // Databases from before sliding sessions. Epoch ms of the sign-in; NULL = issued earlier.
  `ALTER TABLE pv_auth_sessions ADD COLUMN IF NOT EXISTS created_at BIGINT`,
  `CREATE INDEX IF NOT EXISTS idx_pv_auth_sessions_user ON pv_auth_sessions(user_id)`,
  `CREATE TABLE IF NOT EXISTS pv_auth_rate_limits (
     key TEXT PRIMARY KEY,
     count INTEGER NOT NULL,
     window_start BIGINT NOT NULL
   )`,
];

// Legacy Neon Auth (Better Auth) user tables, in lookup order. Neon Auth
// provisions a dedicated `neon_auth` schema in the same database; the bare
// `"user"` candidate covers a public-schema Better Auth layout. Only `id`
// and `email` are read — both exist under either column-naming convention.
const LEGACY_USER_QUERIES: string[] = [
  'SELECT id FROM neon_auth."user" WHERE lower(email) = lower($1) LIMIT 1',
  'SELECT id FROM neon_auth.users WHERE lower(email) = lower($1) LIMIT 1',
  'SELECT id FROM "user" WHERE lower(email) = lower($1) LIMIT 1',
];

function rowToMagicToken(r: Record<string, unknown>): MagicTokenRow {
  return {
    token_hash: String(r['token_hash']),
    email: String(r['email']),
    expires_at: Number(r['expires_at']),
    used: Number(r['used']),
    scheme: (r['scheme'] as string | null) ?? null,
    code_hash: (r['code_hash'] as string | null) ?? null,
    code_attempts: Number(r['code_attempts']),
  };
}

const MAGIC_COLS = 'token_hash, email, expires_at, used, scheme, code_hash, code_attempts';

export function createNeonStore(exec: SqlExecutor = neonExecutor): AuthStore {
  let schemaReady: Promise<void> | null = null;
  const ready = (): Promise<void> => {
    if (!schemaReady) {
      schemaReady = (async () => {
        for (const stmt of SCHEMA) await exec(stmt, []);
      })();
    }
    return schemaReady;
  };

  async function findLegacyUserId(email: string): Promise<string | null> {
    for (const q of LEGACY_USER_QUERIES) {
      try {
        const rows = await exec(q, [email]);
        const id = rows[0]?.['id'];
        if (id != null && String(id) !== '') return String(id);
      } catch {
        /* table absent in this deployment — try the next candidate */
      }
    }
    return null;
  }

  async function findSession(tokenHash: string, now: number): Promise<SessionRecord | null> {
    await ready();
    const rows = await exec(
      `SELECT s.user_id AS id, u.email, s.expires_at, s.created_at FROM pv_auth_sessions s
       JOIN pv_auth_users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > $2 AND u.deleted_at IS NULL`,
      [tokenHash, now],
    );
    const r = rows[0];
    if (!r) return null;
    return {
      user: { id: String(r['id']), email: String(r['email']) },
      expires_at: Number(r['expires_at']),
      created_at: r['created_at'] == null ? null : Number(r['created_at']),
    };
  }

  return {
    async findUserByEmail(email) {
      await ready();
      const rows = await exec(
        'SELECT id, email FROM pv_auth_users WHERE email = $1 AND deleted_at IS NULL',
        [email],
      );
      const r = rows[0];
      return r ? ({ id: String(r['id']), email: String(r['email']) } satisfies AccountUser) : null;
    },

    async createUser(email) {
      await ready();
      // email is UNIQUE, so a soft-deleted row still holds the address: free it.
      await exec(
        `UPDATE pv_auth_users SET email = 'deleted:' || id || ':' || email
         WHERE email = $1 AND deleted_at IS NOT NULL`,
        [email],
      );
      // Adopt the legacy Neon Auth id for this email when one exists, so
      // existing app data (keyed by that id) follows the user into the
      // passwordless world. Otherwise, or when a row (a deleted account)
      // already owns that id, mint a fresh UUID (the lib default).
      const legacyId = await findLegacyUserId(email);
      const taken =
        legacyId !== null &&
        (await exec('SELECT id FROM pv_auth_users WHERE id = $1', [legacyId])).length > 0;
      const id = legacyId !== null && !taken ? legacyId : crypto.randomUUID();
      const rows = await exec(
        `INSERT INTO pv_auth_users (id, email) VALUES ($1, $2)
         ON CONFLICT (email) DO NOTHING
         RETURNING id, email`,
        [id, email],
      );
      if (rows[0]) return { id: String(rows[0]['id']), email: String(rows[0]['email']) };
      // Lost a create race — the row exists now; read it back.
      const existing = await exec(
        'SELECT id, email FROM pv_auth_users WHERE email = $1 AND deleted_at IS NULL',
        [email],
      );
      const r = existing[0];
      if (!r) throw new Error('pv_auth_users insert/readback failed');
      return { id: String(r['id']), email: String(r['email']) };
    },

    async insertMagicToken(row) {
      await ready();
      await exec(
        'INSERT INTO pv_auth_magic_tokens (token_hash, email, expires_at, scheme, code_hash) VALUES ($1, $2, $3, $4, $5)',
        [row.token_hash, row.email, row.expires_at, row.scheme, row.code_hash],
      );
    },

    async findMagicToken(tokenHash) {
      await ready();
      const rows = await exec(
        `SELECT ${MAGIC_COLS} FROM pv_auth_magic_tokens WHERE token_hash = $1`,
        [tokenHash],
      );
      return rows[0] ? rowToMagicToken(rows[0]) : null;
    },

    async findLiveMagicTokenByEmail(email, now) {
      await ready();
      // D1's store orders by rowid; Postgres has no rowid — the intent's
      // expiry is monotonic with creation, and token_hash breaks any tie
      // deterministically. (The PK is a random hash, so ties in expires_at
      // within the same millisecond are the only ambiguity, and any live
      // row for the email is the same user's current intent in practice:
      // the rate limiter caps minting at 3 per 10 minutes.)
      const rows = await exec(
        `SELECT ${MAGIC_COLS} FROM pv_auth_magic_tokens
         WHERE email = $1 AND used = 0 AND expires_at > $2
         ORDER BY expires_at DESC, token_hash DESC LIMIT 1`,
        [email, now],
      );
      return rows[0] ? rowToMagicToken(rows[0]) : null;
    },

    async burnMagicToken(tokenHash) {
      await ready();
      await exec('UPDATE pv_auth_magic_tokens SET used = 1 WHERE token_hash = $1', [tokenHash]);
    },

    async bumpCodeAttempts(tokenHash) {
      await ready();
      await exec(
        'UPDATE pv_auth_magic_tokens SET code_attempts = code_attempts + 1 WHERE token_hash = $1',
        [tokenHash],
      );
    },

    async deleteMagicToken(tokenHash) {
      await ready();
      await exec('DELETE FROM pv_auth_magic_tokens WHERE token_hash = $1', [tokenHash]);
    },

    async insertSession(s) {
      await ready();
      await exec(
        'INSERT INTO pv_auth_sessions (token_hash, user_id, expires_at, created_at) VALUES ($1, $2, $3, $4)',
        [s.token_hash, s.user_id, s.expires_at, s.created_at],
      );
    },

    findSession,

    async findSessionUser(tokenHash, now) {
      return (await findSession(tokenHash, now))?.user ?? null;
    },

    async extendSession(tokenHash, expiresAt, createdAt) {
      await ready();
      await exec(
        'UPDATE pv_auth_sessions SET expires_at = $1, created_at = $2 WHERE token_hash = $3 AND expires_at < $1',
        [expiresAt, createdAt, tokenHash],
      );
    },

    async deleteSession(tokenHash) {
      await ready();
      await exec('DELETE FROM pv_auth_sessions WHERE token_hash = $1', [tokenHash]);
    },

    async getRate(key) {
      await ready();
      const rows = await exec('SELECT count, window_start FROM pv_auth_rate_limits WHERE key = $1', [key]);
      const r = rows[0];
      return r ? { count: Number(r['count']), window_start: Number(r['window_start']) } : null;
    },

    async resetRate(key, now) {
      await ready();
      await exec(
        `INSERT INTO pv_auth_rate_limits (key, count, window_start) VALUES ($1, 1, $2)
         ON CONFLICT (key) DO UPDATE SET count = 1, window_start = EXCLUDED.window_start`,
        [key, now],
      );
    },

    async bumpRate(key) {
      await ready();
      await exec('UPDATE pv_auth_rate_limits SET count = count + 1 WHERE key = $1', [key]);
    },
  };
}

/** The app-wide store singleton (production executor). */
export const authStore: AuthStore = createNeonStore();
