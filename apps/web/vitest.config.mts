import path from 'node:path';
import { defineConfig } from 'vitest/config';

// No React plugin needed: the bundler compiles TSX with the automatic JSX
// runtime declared in tsconfig.json ("jsx": "react-jsx").
export default defineConfig({
  resolve: {
    alias: { '@': path.resolve(import.meta.dirname, 'src') },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    css: false,
    restoreMocks: true,
  },
});
