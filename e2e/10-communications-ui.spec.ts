import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
const user = '11111111-1111-4111-8111-111111111111',
  id = '22222222-2222-4222-8222-222222222222';
const at = '2026-12-05T08:00:00Z';
// Relative to now so the "scheduled" state never goes stale (Nairobi is UTC+3, no DST).
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000);
const nairobiLocal = (d: Date) => new Date(d.getTime() + 3 * 3_600_000).toISOString().slice(0, 16);
async function common(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/auth/refresh'))
      return route.fulfill({ json: { accessToken: 'ui-fixture' } });
    if (path === '/api/v1/admin/auth/me')
      return route.fulfill({
        json: {
          id: user,
          fullName: 'Fixture Founder',
          email: 'founder@example.test',
          role: 'platform_owner',
        },
      });
    if (path === '/api/v1/users/me')
      return route.fulfill({
        json: {
          id: user,
          fullName: 'Fixture Customer',
          email: 'customer@example.test',
          activeHouseholdId: id,
          households: [
            {
              householdId: id,
              name: 'Fixture household',
              active: true,
              role: 'owner',
              suspended: true,
            },
          ],
        },
      });
    if (path === '/api/v1/billing/status')
      return route.fulfill({
        json: {
          role: 'owner',
          canManageBilling: true,
          entitlement: {
            status: 'expired',
            trialEndsAt: at,
            currentPeriodEnd: null,
            graceEndsAt: null,
            cancelAtPeriodEnd: false,
            planCode: null,
          },
          renewalOptIn: false,
          billingPhoneMasked: null,
          pendingPaymentId: null,
          providerMode: 'fake',
        },
      });
    if (path === '/api/v1/announcements')
      return route.fulfill({ json: { items: [], total: 0, page: 1, limit: 25 } });
    if (path === '/api/v1/admin/auth/reauthenticate')
      return route.fulfill({ json: { status: 'verified' } });
    return route.fulfill({
      status: 404,
      json: { code: 'missing_fixture', message: `Missing fixture: ${path}` },
    });
  });
  return errors;
}
test('private customer ticket remains accessible when expired/suspended, founder replies, keyboard and responsive themes', async ({
  page,
}, info) => {
  const errors = await common(page);
  let status = 'open',
    created = false;
  const messages = [
    { id: user, authorKind: 'customer', body: '<b>Plain text support</b>', createdAt: at },
  ];
  await page.route(/\/api\/v1\/(support\/tickets|admin\/support)/, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === 'POST') {
      const payload = route.request().postDataJSON();
      if (path.endsWith('/messages')) {
        const founder = path.includes('/admin/');
        messages.push({
          id: String(messages.length),
          authorKind: founder ? 'founder' : 'customer',
          body: payload.body,
          createdAt: at,
        });
        status = founder ? 'awaiting_customer' : 'open';
      } else if (path.endsWith('/state')) status = payload.status;
      else created = true;
      return route.fulfill({ status: path.endsWith('/state') ? 200 : 201, json: { id, status } });
    }
    return route.fulfill({
      json: path.endsWith(id)
        ? {
            id,
            subject: 'Access question',
            status,
            messages: { items: messages, total: messages.length, page: 1, limit: 25 },
          }
        : {
            items: created
              ? [{ id, subject: 'Access question', status, createdAt: at, updatedAt: at }]
              : [],
            total: created ? 1 : 0,
            page: 1,
            limit: 25,
          },
    });
  });
  await page.goto('/support');
  await expect(page.getByRole('heading', { name: 'Support', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'New ticket' }).click();
  await page.getByLabel('Subject', { exact: true }).fill('Access question');
  await page.getByLabel('Message', { exact: true }).fill('<b>Plain text support</b>');
  await page.getByRole('button', { name: 'Send ticket' }).click();
  await expect(page.getByText('<b>Plain text support</b>', { exact: true })).toBeVisible();
  await expect(page.locator('.support-thread b')).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: info.outputPath('support-desktop-light.png'), fullPage: true });
  await page.goto(`/admin/support?ticket=${id}`);
  await page.getByLabel('Message', { exact: true }).fill('We can help with your access.');
  await page.getByRole('button', { name: 'Send reply' }).click();
  await expect(page.getByText('Awaiting customer', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Mark resolved' }).click();
  await expect(page.getByText('Resolved', { exact: true })).toBeVisible();
  await page.goto(`/support?ticket=${id}`);
  await page.getByLabel('Message', { exact: true }).fill('Thank you. One more question.');
  await page.getByLabel('Message', { exact: true }).press('Tab');
  await expect(page.getByRole('button', { name: 'Send reply' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Open', { exact: true })).toBeVisible();
  for (const theme of ['light', 'dark'])
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    }
  await page.setViewportSize({ width: 390, height: 900 });
  await page.screenshot({ path: info.outputPath('support-mobile-dark.png'), fullPage: true });
  expect(errors).toEqual([]);
});
test('announcement draft, preview confirmation focus, schedule and cancel; unsubscribe requires explicit confirmation', async ({
  page,
}, info) => {
  const errors = await common(page);
  let row = {
    id,
    createdBy: user,
    title: '',
    body: '',
    emailEnabled: false,
    version: 1,
    status: 'draft',
    startsAt: inDays(2).toISOString(),
    expiresAt: inDays(8).toISOString(),
    publishedAt: null as string | null,
    createdAt: at,
    updatedAt: at,
  };
  let saved = false,
    unsubscribed = false;
  await page.route('**/api/v1/admin/announcements**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === 'GET')
      return route.fulfill({
        json: { items: saved ? [row] : [], total: saved ? 1 : 0, page: 1, limit: 25 },
      });
    if (path.endsWith('/preview'))
      return route.fulfill({
        json: {
          announcement: row,
          recipientCount: 1,
          previewToken: 'fixture-current-preview',
          emailAvailable: true,
        },
      });
    if (path.endsWith('/publish')) {
      expect(route.request().postDataJSON()).toEqual({
        previewToken: 'fixture-current-preview',
        confirmed: true,
      });
      row = { ...row, status: 'published', publishedAt: at };
    } else if (path.endsWith('/cancel')) row = { ...row, status: 'canceled' };
    else {
      row = { ...row, ...route.request().postDataJSON() };
      saved = true;
    }
    return route.fulfill({ json: row });
  });
  await page.route('**/api/v1/announcements/unsubscribe', async (route) => {
    unsubscribed = true;
    return route.fulfill({ json: { productUpdates: false } });
  });
  await page.goto('/admin/announcements');
  await page.getByRole('button', { name: 'New announcement' }).click();
  await page.getByLabel('Title', { exact: true }).fill('A useful update');
  await page.getByLabel('Message (plain text)').fill('An announcement for opted-in customers.');
  await page.getByLabel('Starts at (Nairobi time)').fill(nairobiLocal(inDays(2)));
  await page.getByLabel('Expires at (Nairobi time)').fill(nairobiLocal(inDays(8)));
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await page.getByRole('button', { name: 'Preview saved draft' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByLabel('Founder password to confirm')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Preview saved draft' })).toBeFocused();
  await page.getByRole('button', { name: 'Preview saved draft' }).click();
  for (const theme of ['light', 'dark'])
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    }
  await page.screenshot({
    path: info.outputPath('announcement-preview-mobile-dark.png'),
    fullPage: true,
  });
  await page.getByLabel('Founder password to confirm').fill('fixture password');
  await page.getByRole('button', { name: 'Confirm publication' }).click();
  await expect(page.getByText('scheduled', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel publication' }).click();
  await expect(page.getByText('canceled', { exact: true })).toBeVisible();
  await page.goto(`/unsubscribe#userId=${user}&campaignId=${id}&token=${'a'.repeat(64)}`);
  await expect(page.getByRole('button', { name: 'Confirm unsubscribe' })).toBeVisible();
  expect(unsubscribed).toBe(false);
  await page.getByRole('button', { name: 'Confirm unsubscribe' }).click();
  await expect(page.getByRole('status')).toContainText('You are unsubscribed');
  expect(unsubscribed).toBe(true);
  expect(new URL(page.url()).hash).toBe('');
  expect(errors).toEqual([]);
});
