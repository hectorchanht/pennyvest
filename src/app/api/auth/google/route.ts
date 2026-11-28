import { NextResponse } from 'next/server';

// POST /api/auth/google — Google sign-in is part of the Dawn standard but
// PennyVest has no Google OAuth client ID configured yet, so the leg is
// honestly not-configured (the lib returns the same result when
// googleClientId is unset). No UI calls this route today; it lights up
// when a client ID lands — config only, no code change.
export async function POST() {
  return NextResponse.json({ err: 'not-configured' }, { status: 501 });
}
