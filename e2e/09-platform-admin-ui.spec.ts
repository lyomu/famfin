import { test, expect } from '@playwright/test';

// Frontend state/interaction coverage with isolated API fixtures. Real admin authorization and
// state transitions are covered by platform-admin.int.ts against PostgreSQL/Redis.
const founder = '11111111-1111-4111-8111-111111111111';
const user = '22222222-2222-4222-8222-222222222222';
test('founder sign-in, navigation, corrective action and responsive themes', async ({
  page,
}, testInfo) => {
  const errors: string[] = [],
    customerRequests: string[] = [];
  let disabled = false;
  page.on('pageerror', (error) => errors.push(error.message));
  const record = () => ({
    id: user,
    fullName: 'Fixture Customer',
    email: 'fixture@example.test',
    status: disabled ? 'disabled' : 'active',
    verified: true,
    createdAt: '2026-12-04T08:00:00.000Z',
  });
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url()),
      path = url.pathname.replace('/api/v1/admin', '');
    if (!url.pathname.startsWith('/api/v1/admin/')) {
      customerRequests.push(url.pathname);
      await route.fulfill({
        status: 500,
        json: { message: 'Customer API must not be called by admin root' },
      });
      return;
    }
    let data: unknown;
    if (path === '/auth/refresh') {
      await route.fulfill({ status: 401, json: { code: 'unauthenticated', message: 'Sign in' } });
      return;
    }
    if (path === '/auth/login') data = { challengeId: '33333333-3333-4333-8333-333333333333' };
    else if (path === '/auth/verify') data = { accessToken: 'isolated-ui-fixture' };
    else if (path === '/auth/me')
      data = {
        id: founder,
        fullName: 'Fixture Founder',
        email: 'founder@example.test',
        role: 'platform_owner',
      };
    else if (path === '/overview')
      data = {
        users: 2,
        households: 1,
        disabledUsers: 0,
        suspendedHouseholds: 0,
        pendingPrivacyRequests: 1,
        failedEmails: 0,
        paymentIssues: 0,
        testCollections: '299.00',
        liveCollections: null,
        subscriptionStates: [{ status: 'trialing', count: 1 }],
        pendingEmails: 0,
        oldestPendingEmailAt: null,
        newUsers: 1,
        newHouseholds: 1,
        usersTrend: [1, 1, 1, 1, 1, 2, 2],
        householdsTrend: [0, 0, 1, 1, 1, 1, 1],
        collectionsDaily: Array.from({ length: 30 }, (_, i) => ({
          date: `2026-11-${String(i + 1).padStart(2, '0')}`,
          amount: i === 29 ? '299.00' : '0.00',
        })),
        collections30: '299.00',
        collectionsPrevious30: '0.00',
        collectionRate: 100,
      };
    else if (path === '/health')
      data = {
        dependencies: { postgres: { ok: true }, redis: { ok: true } },
        worker: { status: 'healthy' },
      };
    else if (path === `/users/${user}/activity`) data = { items: [], page: 1, limit: 20, total: 0 };
    else if (path === '/users')
      data = {
        title: 'Users',
        columns: [
          { key: 'fullName', label: 'Full name' },
          { key: 'email', label: 'Email' },
          { key: 'status', label: 'Status' },
        ],
        items: [record()],
        total: 1,
        page: 1,
        limit: 25,
      };
    else if (path === `/users/${user}`) data = { record: record(), related: [] };
    else if (path === '/auth/reauthenticate') data = { status: 'verified' };
    else if (path === `/users/${user}/actions`) {
      disabled = true;
      data = { status: 'accepted' };
    } else {
      await route.fulfill({
        status: 404,
        json: { code: 'not_found', message: 'No UI fixture for this request' },
      });
      return;
    }
    await route.fulfill({ json: data });
  });
  await page.goto('/admin/login');
  await expect(page.getByRole('heading', { name: 'Founder sign-in' })).toBeVisible();
  await page.getByLabel('Email', { exact: true }).fill('founder@example.test');
  await page.getByLabel('Password', { exact: true }).fill('isolated fixture password');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('6-digit email code').fill('123456');
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Platform overview' })).toBeVisible();
  for (const theme of ['light', 'dark'])
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(
        (value) => document.documentElement.setAttribute('data-theme', value),
        theme,
      );
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      await page.screenshot({
        path: testInfo.outputPath(`admin-${theme}-${width}.png`),
        fullPage: true,
      });
    }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('link', { name: 'Users', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Users', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'View', exact: true }).click();
  await page.getByRole('button', { name: 'Suspend account' }).click();
  await page.getByLabel('Reason', { exact: true }).fill('UI fixture access review');
  await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toBeDisabled();
  await page.getByLabel('Type SUSPEND to confirm').fill('SUSPEND');
  await page.getByLabel('Confirm your password').fill('isolated fixture password');
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('disabled', { exact: true })).toBeVisible();
  expect(customerRequests).toEqual([]);
  expect(errors).toEqual([]);
});
