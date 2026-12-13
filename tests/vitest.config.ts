import path from 'node:path';
import { defineConfig } from 'vitest/config';

// API, permission and sync tests against the real backend (no mocks).
// Run them with `pnpm test:api`, which starts the backend; `vitest run` alone
// expects DESPENSA_API_URL to point at a running test instance.
export default defineConfig({
  resolve: {
    // The sync tests drive the web app's real API client and transport.
    alias: { '@': path.resolve(import.meta.dirname, '../apps/web/src') },
  },
  test: {
    environment: 'node',
    include: ['api/**/*.test.ts'],
    setupFiles: ['./api/setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // One file at a time: every test creates its own users, so files could
    // share the backend, but the BUG-001 tests freeze it for several seconds
    // and would make unrelated tests in other files fail with ECONNRESET.
    fileParallelism: false,
  },
});
