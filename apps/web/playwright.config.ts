import { defineConfig, devices } from '@playwright/test';

/**
 * E2E tests run against the full stack (web :3000 + API :3001 + seeded DB, simulated integrations).
 * The web server is NOT started here: run `pnpm dev` (and `pnpm db:seed`) first, then
 * `pnpm --filter @tanco/web test:e2e`. Override with E2E_BASE_URL / E2E_API_URL.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
