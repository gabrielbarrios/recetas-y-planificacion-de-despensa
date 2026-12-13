import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      '**/out/**',
      '**/.next/**',
      '**/.cache/**',
      '**/.tmp/**',
      '**/.strapi/**',
      '**/coverage/**',
      '**/playwright-report/**',
      '**/test-results/**',
      'apps/backend/types/generated/**',
      'apps/mobile/android/**',
      'apps/web/public/sw.js',
      '**/next-env.d.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    // UI code never talks to the network or to Dexie directly (ARCHITECTURE §5).
    files: ['apps/web/src/app/**', 'apps/web/src/components/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: [{ name: 'dexie', message: 'Use the data hooks and repositories instead.' }] },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'fetch', message: 'Use the API client in src/data instead.' },
      ],
    },
  },
);
