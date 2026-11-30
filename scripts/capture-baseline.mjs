// Captures reference screenshots of the ORIGINAL prototype (visual parity baseline).
// Usage: node scripts/capture-baseline.mjs   (uses installed Microsoft Edge/Chrome via playwright-core)
import { mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';

const file = resolve('prototype/famfin_kenya_budget_tracker_improved_ui_v2.html');
const out = resolve('docs/reference-screenshots');
mkdirSync(out, { recursive: true });

const pages = [
  'dashboard',
  'transactions',
  'budgets',
  'goals',
  'debts',
  'bills',
  'household',
  'reports',
  'settings',
];
const viewports = { desktop: { width: 1440, height: 900 }, mobile: { width: 390, height: 844 } };

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge' });
try {
  for (const theme of ['light', 'dark']) {
    for (const [vpName, viewport] of Object.entries(viewports)) {
      const ctx = await browser.newContext({
        viewport,
        locale: 'en-KE',
        timezoneId: 'Africa/Nairobi',
      });
      const page = await ctx.newPage();
      await page.addInitScript((t) => localStorage.setItem('famfin_theme', t), theme);
      await page.goto(pathToFileURL(file).href);
      for (const p of pages) {
        await page.click(`[data-page="${p}"]`);
        // Date label depends on today's date; mask it so the baseline is stable.
        await page.screenshot({
          path: `${out}/${p}-${theme}-${vpName}.png`,
          fullPage: true,
          mask: [page.locator('#dateLabel')],
        });
      }
      await ctx.close();
    }
  }
} finally {
  await browser.close();
}
console.log('done');
