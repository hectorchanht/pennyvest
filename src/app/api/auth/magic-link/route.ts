import { NextResponse } from 'next/server';
import { requestMagicLink, requestIp } from '@dawn-studio/auth';
import { authConfig, authStore } from '@/lib/auth/server';

// POST /api/auth/magic-link { email } — sign-in step 1: mint ONE intent
// (magic-link token + 6-digit code) and email both in the united template.
// Result strings map 1:1 to the DawnAuthClient's expectations ({ err }).
export async function POST(request: Request) {
  let body: { email?: unknown; scheme?: unknown };
  try {
    body = (await request.json()) as { email?: unknown; scheme?: unknown };
  } catch {
    return NextResponse.json({ err: 'invalid-email' }, { status: 400 });
  }
  const email = typeof body.email === 'string' ? body.email : '';
  const result = await requestMagicLink(authStore, authConfig, {
    email,
    origin: new URL(request.url).origin,
    ip: requestIp(request),
    ...(typeof body.scheme === 'string' ? { scheme: body.scheme } : {}),
  });
  switch (result) {
    case 'ok':
      return NextResponse.json({ ok: true });
    case 'invalid-email':
      return NextResponse.json({ err: 'invalid-email' }, { status: 400 });
    case 'invalid-scheme':
      return NextResponse.json({ err: 'invalid-scheme' }, { status: 400 });
    case 'rate-limited':
      return NextResponse.json({ err: 'rate-limited' }, { status: 429 });
    case 'not-configured':
      return NextResponse.json({ err: 'not-configured' }, { status: 503 });
    case 'send-failed':
      return NextResponse.json({ err: 'send-failed' }, { status: 502 });
  }
}
