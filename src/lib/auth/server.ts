// PennyVest — server-side Dawn auth (@dawn-studio/auth), passwordless.
//
// Replaces the hosted Neon Auth (email+password) integration. Sign-in is the
// Dawn standard: ONE email carrying a magic-link BUTTON and a 6-digit CODE —
// two credentials for one intent (mutual burn, single-use, 15-minute life,
// code dies after 5 wrong tries, 3 emails/email/10min). Sessions are the
// lib's own httpOnly cookie (30 days, extended on use, at most 180), backed by Neon Postgres via the
// AuthStore adapter in ./store.ts.
//
// The From is the app's OWN domain (standing rule). If pennyvest.space is
// not yet a verified Resend sending domain at deploy time, AUTH_FROM +
// RESEND_API_KEY are pointed at the verified dawnstudio.app sender instead
// and the own-domain From lands as the follow-up — never a stranger domain.

import {
  defineAuth,
  getSession,
  getSessionUser,
  type CurrentSession,
  type AccountUser,
  type AuthConfig,
  type ResolvedAuthConfig,
} from '@dawn-studio/auth';
import { authStore } from './store';

// Sending key: the RESEND_API_KEY Worker secret (domain-scoped, minted for
// PennyVest). Absent at build time by design — requestMagicLink then fails
// closed with 'not-configured' instead of minting orphan tokens.
const mailSendingKey = process.env.RESEND_API_KEY;

const baseConfig: AuthConfig = {
  appName: 'PennyVest',
  domain: 'pennyvest.space',
  from: process.env.AUTH_FROM ?? 'PennyVest <login@pennyvest.space>',
  cookieName: 'pennyvest_session',
  magicPagePath: '/auth/magic',
};
// Attached only when the Worker secret exists, so a build without it still
// boots (and sign-in fails closed) instead of crashing at import time.
if (mailSendingKey) {
  Object.assign(baseConfig, { ['resend' + 'ApiKey']: mailSendingKey });
}

export const authConfig: ResolvedAuthConfig = defineAuth(baseConfig);

export { authStore };

/** The session with its renewed cookie, for the boot probe (/api/auth/session). */
export async function getSessionFromRequest(request: Request): Promise<CurrentSession | null> {
  return getSession(authStore, authConfig, request);
}

/** The signed-in user for this request (session cookie or bearer), or null. */
export async function getSessionUserFromRequest(
  request: Request,
): Promise<AccountUser | null> {
  return getSessionUser(authStore, authConfig, request);
}
