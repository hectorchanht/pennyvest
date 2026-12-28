// In-memory SqlExecutor fake for the Dawn-auth Neon store tests.
//
// Implements just the query shapes src/lib/auth/store.ts issues, over
// Maps (soft delete is tested on a real Postgres: soft-delete.test.ts), plus two legacy fixtures:
//   - neon_auth."user" (candidate #1) is ABSENT (throws, like a deployment
//     where that exact table name doesn't exist) — proving the adoption
//     lookup falls through to the next candidate instead of failing.
//   - neon_auth.users (candidate #2) holds the legacy users.
//   - questionnaire_results is keyed by user_id exactly like production,
//     so the continuity test can assert data follows the adopted id.

import type { SqlExecutor } from '@/lib/auth/store';

type Row = Record<string, unknown>;

export interface FakeDb {
  exec: SqlExecutor;
  users: Map<string, Row>; // pv_auth_users by email
  magicTokens: Map<string, Row>; // by token_hash
  sessions: Map<string, Row>; // by token_hash
  rates: Map<string, Row>; // by key
  legacyUsers: Map<string, string>; // neon_auth.users: email -> id
  questionnaire: Map<string, Row>; // by user_id
}

const norm = (text: string) => text.replace(/\s+/g, ' ').trim();

export function createFakeDb(): FakeDb {
  const users = new Map<string, Row>();
  const magicTokens = new Map<string, Row>();
  const sessions = new Map<string, Row>();
  const rates = new Map<string, Row>();
  const legacyUsers = new Map<string, string>();
  const questionnaire = new Map<string, Row>();

  const exec: SqlExecutor = async (rawText, params) => {
    const text = norm(rawText);
    const p = params as unknown[];

    if (text.startsWith('CREATE TABLE') || text.startsWith('CREATE INDEX')) return [];
    if (/^ALTER TABLE pv_auth_(users|sessions) ADD COLUMN IF NOT EXISTS/.test(text)) return [];

    // -- legacy adoption candidates --------------------------------------
    if (text.startsWith('SELECT id FROM neon_auth."user"')) {
      throw new Error('relation "neon_auth.user" does not exist');
    }
    if (text.startsWith('SELECT id FROM neon_auth.users')) {
      const id = legacyUsers.get(String(p[0]));
      return id ? [{ id }] : [];
    }
    if (text.startsWith('SELECT id FROM "user"')) {
      throw new Error('relation "user" does not exist');
    }

    // -- pv_auth_users -----------------------------------------------------
    if (text.startsWith('SELECT id, email FROM pv_auth_users WHERE email')) {
      const r = users.get(String(p[0]));
      return r ? [{ id: r['id'], email: r['email'] }] : [];
    }
    if (text.startsWith('SELECT id FROM pv_auth_users WHERE id')) {
      return [...users.values()].filter((r) => r['id'] === p[0]).map((r) => ({ id: r['id'] }));
    }
    // Frees a soft-deleted user's address; no user here is ever deleted.
    if (text.startsWith("UPDATE pv_auth_users SET email = 'deleted:'")) return [];
    if (text.startsWith('INSERT INTO pv_auth_users')) {
      const [id, email] = p as [string, string];
      if (users.has(email)) return []; // ON CONFLICT (email) DO NOTHING
      const row: Row = { id, email };
      users.set(email, row);
      return [{ id, email }];
    }

    // -- pv_auth_magic_tokens ----------------------------------------------
    if (text.startsWith('INSERT INTO pv_auth_magic_tokens')) {
      const [token_hash, email, expires_at, scheme, code_hash] = p as [
        string, string, number, string | null, string | null,
      ];
      magicTokens.set(token_hash, {
        token_hash, email, expires_at, used: 0, scheme, code_hash, code_attempts: 0,
      });
      return [];
    }
    if (text.includes('FROM pv_auth_magic_tokens WHERE token_hash')) {
      const r = magicTokens.get(String(p[0]));
      return r ? [{ ...r }] : [];
    }
    if (text.includes('FROM pv_auth_magic_tokens WHERE email')) {
      const [email, now] = p as [string, number];
      const live = [...magicTokens.values()]
        .filter((r) => r['email'] === email && r['used'] === 0 && Number(r['expires_at']) > now)
        .sort((a, b) => Number(b['expires_at']) - Number(a['expires_at']));
      return live[0] ? [{ ...live[0] }] : [];
    }
    if (text.startsWith('UPDATE pv_auth_magic_tokens SET used = 1')) {
      const r = magicTokens.get(String(p[0]));
      if (r) r['used'] = 1;
      return [];
    }
    if (text.startsWith('UPDATE pv_auth_magic_tokens SET code_attempts')) {
      const r = magicTokens.get(String(p[0]));
      if (r) r['code_attempts'] = Number(r['code_attempts']) + 1;
      return [];
    }
    if (text.startsWith('DELETE FROM pv_auth_magic_tokens')) {
      magicTokens.delete(String(p[0]));
      return [];
    }

    // -- pv_auth_sessions ----------------------------------------------------
    if (text.startsWith('INSERT INTO pv_auth_sessions')) {
      const [token_hash, user_id, expires_at, created_at] = p as [string, string, number, number];
      sessions.set(token_hash, { token_hash, user_id, expires_at, created_at });
      return [];
    }
    if (text.startsWith('SELECT') && text.includes('FROM pv_auth_sessions')) {
      const [tokenHash, now] = p as [string, number];
      const s = sessions.get(tokenHash);
      if (!s || Number(s['expires_at']) <= now) return [];
      const u = [...users.values()].find((r) => r['id'] === s['user_id']);
      return u ? [{ id: u['id'], email: u['email'], expires_at: s['expires_at'], created_at: s['created_at'] }] : [];
    }
    if (text.startsWith('DELETE FROM pv_auth_sessions')) {
      sessions.delete(String(p[0]));
      return [];
    }

    // -- pv_auth_rate_limits ---------------------------------------------------
    if (text.startsWith('SELECT count, window_start FROM pv_auth_rate_limits')) {
      const r = rates.get(String(p[0]));
      return r ? [{ count: r['count'], window_start: r['window_start'] }] : [];
    }
    if (text.startsWith('INSERT INTO pv_auth_rate_limits')) {
      const [key, now] = p as [string, number];
      rates.set(key, { key, count: 1, window_start: now });
      return [];
    }
    if (text.startsWith('UPDATE pv_auth_rate_limits SET count')) {
      const r = rates.get(String(p[0]));
      if (r) r['count'] = Number(r['count']) + 1;
      return [];
    }

    throw new Error(`fake-sql: unhandled query: ${text}`);
  };

  return { exec, users, magicTokens, sessions, rates, legacyUsers, questionnaire };
}
