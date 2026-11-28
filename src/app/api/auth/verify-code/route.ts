import { NextResponse } from 'next/server';
import { requestIp, sessionCookie, verifyCode } from '@dawn-studio/auth';
import { authConfig, authStore } from '@/lib/auth/server';

// POST /api/auth/verify-code { email, code } — sign-in step 2 (code): the
// 6-digit code typed into THIS app (browser tab or home-screen web app —
// the cookie is set in whichever context the code is entered, which is
// what makes the login penetrate the installed app). Every refusal is
// generic: wrong / expired / unknown all answer the same { err }.
export async function POST(request: Request) {
  let body: { email?: unknown; code?: unknown };
  try {
    body = (await request.json()) as { email?: unknown; code?: unknown };
  } catch {
    return NextResponse.json({ err: 'invalid' }, { status: 400 });
  }
  const email = typeof body.email === 'string' ? body.email : '';
  const code = typeof body.code === 'string' ? body.code : '';
  const result = await verifyCode(authStore, authConfig, {
    email,
    code,
    ip: requestIp(request),
  });
  if (!result.ok) {
    switch (result.result) {
      case 'rate-limited':
        return NextResponse.json({ err: 'rate-limited' }, { status: 429 });
      case 'too-many-attempts':
        return NextResponse.json({ err: 'too-many-attempts' }, { status: 401 });
      case 'invalid':
        return NextResponse.json({ err: 'invalid' }, { status: 400 });
      default:
        return NextResponse.json({ err: 'invalid-code' }, { status: 401 });
    }
  }
  return NextResponse.json(
    { user: result.user, token: result.sessionToken },
    { headers: { 'Set-Cookie': sessionCookie(result.sessionToken, authConfig) } },
  );
}
