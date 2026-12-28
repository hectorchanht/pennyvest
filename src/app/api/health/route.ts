import { NextResponse } from 'next/server';
import { authStore, neonExecutor } from '@/lib/auth/store';

export const dynamic = 'force-dynamic';

// GET /api/health — the deploy's live gate (.github/workflows/deploy.yml). A session read
// makes the store migrate its tables; then the live database is asked for the columns.
// 503 when the database is unreachable or not migrated. No user data in the answer.
export async function GET() {
  let deletedAt: string | null = null;
  let createdAt: string | null = null;
  try {
    await authStore.findSessionUser('health-check', Date.now());
    const rows = await neonExecutor(
      `SELECT column_name, data_type FROM information_schema.columns
       WHERE table_schema = current_schema()
         AND ((table_name = 'pv_auth_users' AND column_name = 'deleted_at')
           OR (table_name = 'pv_auth_sessions' AND column_name = 'created_at'))`,
      [],
    );
    const typeOf = (column: string) => {
      const row = rows.find((r) => r['column_name'] === column);
      return row ? String(row['data_type']) : null;
    };
    deletedAt = typeOf('deleted_at');
    createdAt = typeOf('created_at');
  } catch (e) {
    console.error('health: auth database check failed', e);
  }
  const ok = deletedAt !== null && createdAt !== null;
  return NextResponse.json(
    { ok, pv_auth_users: { deleted_at: deletedAt }, pv_auth_sessions: { created_at: createdAt } },
    { status: ok ? 200 : 503, headers: { 'cache-control': 'no-store' } },
  );
}
