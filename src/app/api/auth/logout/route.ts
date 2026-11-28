import { NextResponse } from 'next/server';
import { destroySession } from '@dawn-studio/auth';
import { authConfig, authStore } from '@/lib/auth/server';

// POST /api/auth/logout — delete the server session and clear the cookie.
// Always 200: signing out succeeds from the client's point of view even
// when the session was already gone.
export async function POST(request: Request) {
  const { clearCookie } = await destroySession(authStore, authConfig, request);
  return NextResponse.json(
    { ok: true },
    { headers: { 'Set-Cookie': clearCookie } },
  );
}
