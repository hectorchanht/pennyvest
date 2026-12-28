import { NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/auth/server';

// GET /api/auth/session — the boot probe: { user } or { user: null }. It renews the
// browser's cookie, so an active user is not signed out when the first one runs out.
export async function GET(request: Request) {
  const session = await getSessionFromRequest(request);
  return NextResponse.json(
    { user: session?.user ?? null },
    { headers: session?.setCookie ? { 'Set-Cookie': session.setCookie } : {} },
  );
}
