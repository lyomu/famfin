import { defineConfig } from '@playwright/test';
// Focused frontend fixtures reuse the existing local web server. No customer DB or founder grant
// is changed; real authorization/state transitions are checked separately on isolated Postgres.
export default defineConfig({
  testDir: 'e2e',
  testMatch: '10-communications-ui.spec.ts',
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: [['list']],
  outputDir: 'e2e/.results/communications',
  use: {
    baseURL: 'http://localhost:5173',
    channel: process.env.BROWSER_CHANNEL ?? 'msedge',
    locale: 'en-KE',
    timezoneId: 'Africa/Nairobi',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
});
