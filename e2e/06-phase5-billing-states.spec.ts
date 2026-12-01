import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { expect, test } from './fixtures.js';
import { signUpViaUi } from './helpers.js';

test('Billing loading, API error recovery and expired Owner paywall remain usable', async ({
  page,
}) => {
  const email = await signUpViaUi(page);
  await page.route('**/api/v1/billing/plans', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'test_unavailable', message: 'Catalog unavailable.' }),
    });
  });
  await page.getByRole('link', { name: 'Billing' }).click();
  await expect(page.getByRole('heading', { name: 'Billing', level: 1 })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Loading' }).first()).toBeVisible();
  await page.screenshot({ path: join(tmpdir(), 'famfin-p5-billing-loading.png'), fullPage: true });
  await expect(page.getByRole('alert')).toContainText('Catalog unavailable.');
  await page.screenshot({ path: join(tmpdir(), 'famfin-p5-billing-error.png'), fullPage: true });
  await page.unroute('**/api/v1/billing/plans');
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText(/KES 299.*30 days/)).toBeVisible();

  const db = new pg.Client({
    connectionString:
      process.env.DATABASE_URL ?? 'postgresql://famfin:famfin_dev_only@127.0.0.1:5433/famfin',
  });
  await db.connect();
  try {
    await db.query(
      `UPDATE subscriptions SET trial_started_at = NOW() - INTERVAL '31 days',
        trial_ends_at = NOW() - INTERVAL '1 day'
       WHERE household_id = (
         SELECT h.id FROM households h JOIN users u ON u.id = h.owner_user_id WHERE u.email = $1
       )`,
      [email],
    );
  } finally {
    await db.end();
  }
  await page.reload();
  await expect(page.getByText('State: expired')).toBeVisible();
  await page.getByRole('link', { name: 'Transactions' }).click();
  await expect(page.getByRole('heading', { name: 'Subscription ended' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open Billing' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 900 });
  await page.screenshot({
    path: join(tmpdir(), 'famfin-p5-paywall-390-light.png'),
    fullPage: true,
  });
  await page.getByRole('button', { name: 'Toggle theme' }).click();
  await page.screenshot({ path: join(tmpdir(), 'famfin-p5-paywall-390-dark.png'), fullPage: true });
  await page.getByRole('link', { name: 'Open Billing' }).click();
  await expect(page.getByRole('heading', { name: 'Billing', level: 1 })).toBeVisible();
});
