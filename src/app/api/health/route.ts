import { NextResponse } from 'next/server';
import { authStore, neonExecutor } from '@/lib/auth/store';

export const dynamic = 'force-dynamic';

// GET /api/health — the deploy's live gate (.github/workflows/deploy.yml). A session read
// makes the store migrate its tables; then the live database is asked for the column.
// 503 when the database is unreachable or not migrated. No user data in the answer.
export async function GET() {
  let deletedAt: string | null = null;
  try {
    await authStore.findSessionUser('health-check', Date.now());
    const rows = await neonExecutor(
      `SELECT data_type FROM information_schema.columns
       WHERE table_schema = current_schema() AND table_name = 'pv_auth_users'
         AND column_name = 'deleted_at'`,
      [],
    );
    deletedAt = rows[0] ? String(rows[0]['data_type']) : null;
  } catch (e) {
    console.error('health: auth database check failed', e);
  }
  const ok = deletedAt !== null;
  return NextResponse.json(
    { ok, pv_auth_users: { deleted_at: deletedAt } },
    { status: ok ? 200 : 503, headers: { 'cache-control': 'no-store' } },
  );
}
