import path from 'node:path';
import { defineConfig } from 'vitest/config';

// Storage contract tests: no backend needed, part of `pnpm test`.
export default defineConfig({
  resolve: {
    alias: { '@': path.resolve(import.meta.dirname, '../apps/web/src') },
  },
  test: {
    environment: 'node',
    include: ['contract/**/*.test.ts'],
  },
});
