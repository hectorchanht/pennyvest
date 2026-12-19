import type { NextRequest } from 'next/server';
import { chainTvl } from '@/lib/toppicks/crypto';
import { allowedIds, pickStore } from '@/lib/toppicks/server';

// GET /api/top-picks/defi-tvl[?ids=ethereum,solana] — DeFi TVL (DefiLlama) of
// the chains behind the app's crypto holdings. Always 200 with a PickResult.
export async function GET(req: NextRequest) {
  const ids = allowedIds(req.nextUrl.searchParams.get('ids'));
  const pick = await chainTvl(ids, { store: pickStore });
  return Response.json(pick, { headers: { 'cache-control': 'public, max-age=300, s-maxage=600' } });
}
