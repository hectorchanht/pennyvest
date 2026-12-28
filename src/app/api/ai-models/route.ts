import { listSiteModels } from '@/lib/ai/site-models';

export const dynamic = 'force-dynamic';

/** The models a visitor can pick without a key, or per provider the reason its list is missing. */
export async function GET() {
  return Response.json({ lists: await listSiteModels() });
}
