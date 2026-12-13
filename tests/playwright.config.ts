import { defineConfig, devices } from '@playwright/test';

const WEB_URL = (process.env.DESPENSA_WEB_URL ?? 'http://localhost:3100').replace(/\/+$/, '');

// Servers are started by scripts/run.mjs (`pnpm test:e2e`), not by Playwright.
export default defineConfig({
  testDir: './e2e',
  outputDir: './.tmp/playwright',
  fullyParallel: true,
  forbidOnly: true,
  retries: 0,
  workers: 4,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['json', { outputFile: './.tmp/e2e-results.json' }]],
  use: {
    baseURL: WEB_URL,
    locale: 'es-MX',
    serviceWorkers: 'allow',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
    {
      // Pixel 7: 412 x 839 CSS px, touch, mobile user agent. Only what depends
      // on the screen (accessibility, layout, the bottom bar): functional
      // flows run once, on desktop.
      name: 'mobile',
      testMatch: /(a11y|navigation)[^/]*\.spec\.ts$/,
      use: { ...devices['Pixel 7'] },
    },
  ],
});
