import type { NextRequest } from 'next/server';
import { cryptoQuotes } from '@/lib/toppicks/crypto';
import { allowedIds, cryptoEnv, pickStore } from '@/lib/toppicks/server';

// GET /api/top-picks/crypto[?ids=bitcoin,ethereum] — USD quotes for the app's
// crypto holdings (allowlisted ids only). Always 200 with a PickResult:
// status fresh | stale (last-good) | fallback (items []).
export async function GET(req: NextRequest) {
  const ids = allowedIds(req.nextUrl.searchParams.get('ids'));
  const pick = await cryptoQuotes(ids, { store: pickStore, env: cryptoEnv() });
  return Response.json(pick, { headers: { 'cache-control': 'public, max-age=60, s-maxage=60' } });
}
