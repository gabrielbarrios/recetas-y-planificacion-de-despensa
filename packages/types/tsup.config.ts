import { defineConfig } from 'tsup';

// Dual build: ESM for the Next.js bundler, CommonJS for Strapi.
export default defineConfig({
  entry: ['src/index.ts'],
  format: ['cjs', 'esm'],
  dts: true,
  clean: true,
  sourcemap: true,
  target: 'es2022',
});
