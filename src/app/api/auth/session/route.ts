import { NextResponse } from 'next/server';
import { getSessionUserFromRequest } from '@/lib/auth/server';

// GET /api/auth/session — the boot probe: { user } or { user: null }.
export async function GET(request: Request) {
  const user = await getSessionUserFromRequest(request);
  return NextResponse.json({ user });
}
