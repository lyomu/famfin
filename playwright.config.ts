import { defineConfig } from '@playwright/test';

/**
 * Browser E2E. Uses the machine's installed Edge by default (no browser download);
 * set BROWSER_CHANNEL=chrome (or leave unset on CI after `playwright install chromium`, with
 * BROWSER_CHANNEL=chromium) to change. Needs Docker services: `pnpm services:up`.
 */
const channel = process.env.BROWSER_CHANNEL ?? 'msedge';

export default defineConfig({
  testDir: 'e2e',
  testIgnore: '**/operator/**',
  globalSetup: './e2e/global-setup.ts',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  outputDir: 'e2e/.results',
  use: {
    baseURL: process.env.APP_BASE_URL ?? 'http://localhost:5173',
    channel: channel === 'chromium' ? undefined : channel,
    locale: 'en-KE',
    timezoneId: 'Africa/Nairobi',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node scripts/e2e-stack.mjs',
    url: `${process.env.API_BASE_URL ?? 'http://localhost:3000'}/api/v1/health/ready`,
    // A reused developer API can have different auth limits, provider mode, DB or Redis prefix.
    // The E2E stack must own the server so its fixtures and rate limits are deterministic.
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: 'pipe',
  },
});
