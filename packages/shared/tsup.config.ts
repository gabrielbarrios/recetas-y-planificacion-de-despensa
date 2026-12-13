import { defineConfig } from 'tsup';

// Dual build: ESM for the Next.js bundler, CommonJS for Strapi.
// `testing` is a separate entry so Vitest never reaches application bundles.
export default defineConfig({
  entry: { index: 'src/index.ts', 'testing/index': 'src/testing/index.ts' },
  format: ['cjs', 'esm'],
  dts: true,
  clean: true,
  sourcemap: true,
  target: 'es2022',
  external: ['vitest'],
});
