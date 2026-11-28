import { NextResponse } from 'next/server';
import { sessionCookie, verifyMagicToken } from '@dawn-studio/auth';
import { authConfig, authStore } from '@/lib/auth/server';

// POST /api/auth/verify { token } — sign-in step 2 (link): redeem the magic
// token from the /auth/magic landing page. Burning the link burns the code
// (same intent row). The session rides the httpOnly cookie; the token in
// the body is the native-client seam and is ignored on web.
export async function POST(request: Request) {
  let body: { token?: unknown };
  try {
    body = (await request.json()) as { token?: unknown };
  } catch {
    return NextResponse.json({ err: 'invalid-token' }, { status: 400 });
  }
  const token = typeof body.token === 'string' ? body.token : '';
  const result = await verifyMagicToken(authStore, authConfig, token);
  if (!result.ok) {
    return NextResponse.json({ err: 'invalid-token' }, { status: 401 });
  }
  return NextResponse.json(
    { user: result.user, token: result.sessionToken, scheme: result.scheme },
    { headers: { 'Set-Cookie': sessionCookie(result.sessionToken, authConfig) } },
  );
}
