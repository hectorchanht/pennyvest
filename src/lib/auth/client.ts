'use client';

// PennyVest — browser auth client: a thin React facade over the lib's
// DawnAuthClient (@dawn-studio/auth), keeping the exact surface the app's
// components already consume (authClient.useSession() / .signOut()) while
// the credential underneath becomes the Dawn session cookie.
//
// On web the session token lives ONLY in the httpOnly cookie — this client
// never sees or stores it (DawnAuthClient web mode). useSession() mirrors
// the old Neon Auth hook shape: { data: { user } | null, isPending }.

import { useEffect, useState } from 'react';
import { DawnAuthClient, type AccountUser } from '@dawn-studio/auth';

const dawn = new DawnAuthClient();

export interface SessionUser {
  id: string;
  email: string;
  /** Legacy display-name slot — passwordless users are email-only. */
  name?: string;
  /** Legacy member-since slot — the Dawn user record carries no created_at,
   *  so this stays unset and the profile row simply doesn't render. */
  createdAt?: string;
}

export interface SessionState {
  data: { user: SessionUser } | null;
  isPending: boolean;
}

function toState(user: AccountUser | null, ready: boolean): SessionState {
  return {
    data: user ? { user: { id: user.id, email: user.email } } : null,
    isPending: !ready,
  };
}

function useSession(): SessionState {
  const [state, setState] = useState<SessionState>({ data: null, isPending: true });
  useEffect(() => {
    let live = true;
    const unsubscribe = dawn.subscribe((snap) => {
      if (live) setState(toState(snap.user, snap.ready));
    });
    void dawn.load();
    return () => {
      live = false;
      unsubscribe();
    };
  }, []);
  return state;
}

export const authClient = {
  useSession,
  /** POST /api/auth/logout + drop local state. */
  signOut: (): Promise<void> => dawn.logout(),
  /** Sign-in step 1: email the magic link + 6-digit code. */
  requestLink: (email: string) => dawn.requestLink(email),
  /** Sign-in step 2 (code typed in this app): redeem the 6-digit code. */
  verifyCode: (email: string, code: string) => dawn.verifyCode(email, code),
  /** Sign-in step 2 (link): redeem the magic token — the /auth/magic page. */
  verify: (token: string) => dawn.verify(token),
};
