import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Unit tests only (tests/) — the app itself builds with Next/OpenNext.
// DATABASE_URL is a dummy: the store tests inject a fake SqlExecutor, so
// the real Neon driver is constructed (module load) but never queried.
export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    // next-intl imports 'next/server' without its extension; node alone cannot resolve that.
    server: { deps: { inline: ['next-intl'] } },
    env: {
      DATABASE_URL: 'postgres://test:test@localhost:5432/test',
    },
  },
});
