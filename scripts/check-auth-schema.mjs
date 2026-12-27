// Post-deploy check: the deployed app has migrated its auth tables.
//   DATABASE_URL=… node scripts/check-auth-schema.mjs https://pennyvest.space
// src/lib/auth/store.ts applies its schema on the first auth query, so a session read
// with an unknown cookie runs the migration. This script only reads the database.
import { neon } from '@neondatabase/serverless';

const origin = process.argv[2];
if (!origin || !process.env.DATABASE_URL) {
  console.error('usage: DATABASE_URL=… node scripts/check-auth-schema.mjs <origin>');
  process.exit(2);
}
const sql = neon(process.env.DATABASE_URL);

let last = '';
for (let i = 0; i < 6; i++) {
  if (i) await new Promise((r) => setTimeout(r, 10_000));
  try {
    const res = await fetch(`${origin}/api/auth/session`, {
      headers: { cookie: 'pennyvest_session=deploy-check' },
    });
    const body = await res.text();
    const cols = await sql`SELECT data_type FROM information_schema.columns
      WHERE table_name = 'pv_auth_users' AND column_name = 'deleted_at'`;
    last = `session ${res.status} ${body.slice(0, 80)}; deleted_at: ${cols[0]?.data_type ?? 'missing'}`;
    if (res.status === 200 && body === '{"user":null}' && cols[0]?.data_type === 'bigint') {
      console.log(`auth schema OK — ${last}`);
      process.exit(0);
    }
  } catch (e) {
    last = String(e?.message ?? e);
  }
}
console.error(`::error::auth schema check failed — ${last}`);
process.exit(1);
