import { chromium } from '@playwright/test';

/** Warms Vite's dependency optimiser once so the first test is not hit by a cold-start page reload. */
export default async function globalSetup() {
  const channel = process.env.BROWSER_CHANNEL ?? 'msedge';
  const browser = await chromium.launch({ channel: channel === 'chromium' ? undefined : channel });
  try {
    const page = await browser.newPage();
    for (let i = 0; i < 2; i++) {
      await page.goto(process.env.APP_BASE_URL ?? 'http://localhost:5173/');
      await page.getByRole('heading', { name: 'Welcome back' }).waitFor({ timeout: 45_000 });
      await page.waitForTimeout(2500); // let any dependency re-optimisation reload settle
    }
  } finally {
    await browser.close();
  }
}
