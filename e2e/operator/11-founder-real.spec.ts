import { spawnSync } from 'node:child_process';
import { expect, test } from '../fixtures.js';
import {
  API,
  ORIGIN,
  PASSWORD,
  ApiUser,
  deliveredMail,
  latestCode,
  mailCount,
  setSubscription,
  signUpViaUi,
  withDb,
} from '../helpers.js';

test('real founder password/OTP, operations, private support, Mailpit campaign and unsubscribe', async ({
  page,
  browser,
}, info) => {
  const db = new URL(process.env.DATABASE_URL ?? 'postgresql://invalid/invalid');
  if (
    !['127.0.0.1', 'localhost'].includes(db.hostname) ||
    !/^\/famfin_admin_int_[a-z0-9_]+$/.test(db.pathname)
  )
    throw Error('Synthetic founder provisioning requires an isolated loopback database.');
  const householdName = `Isolated support customer ${Date.now()}`;
  const customerEmail = await signUpViaUi(page, {
    household: householdName,
    name: 'Isolated Customer',
  });
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Product updates', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'Product updates', exact: true })).toBeChecked();
  await expect(page.getByText('Notification preferences saved.', { exact: true })).toBeVisible();
  const founder = await ApiUser.signUp({ name: 'Isolated Founder' });
  // The real CLI refuses unverified accounts; signup above used a real Mailpit OTP.
  const provision = spawnSync(
    process.execPath,
    ['scripts/platform-owner.mjs', 'grant', founder.email, 'Isolated phase 3 browser validation'],
    { env: process.env, encoding: 'utf8' },
  );
  expect(provision.status, 'audited provisioning of the verified synthetic fixture').toBe(0);
  const adminContext = await browser.newContext({
    baseURL: ORIGIN,
    locale: 'en-KE',
    timezoneId: 'Africa/Nairobi',
  });
  const admin = await adminContext.newPage();
  const errors: string[] = [];
  admin.on('pageerror', (e) => errors.push(e.message));
  try {
    await admin.goto('/admin/login');
    await admin.getByLabel('Email', { exact: true }).fill(founder.email);
    await admin.getByLabel('Password', { exact: true }).fill(PASSWORD);
    const before = await mailCount(founder.email);
    await admin.getByRole('button', { name: 'Continue', exact: true }).click();
    await admin.getByLabel('6-digit email code').fill(await latestCode(founder.email, before));
    await admin.getByRole('button', { name: 'Verify and sign in' }).click();
    await expect(admin.getByRole('heading', { name: 'Platform overview' })).toBeVisible();
    await admin.reload();
    await expect(admin.getByRole('heading', { name: 'Platform overview' })).toBeVisible();
    // A separate admin session never grants customer-finance API access.
    expect((await adminContext.request.get(`${API}/transactions`)).status()).toBe(401);
    for (const name of [
      'Users',
      'Subscriptions',
      'Invoices',
      'Payment issues',
      'Email delivery',
      'Privacy requests',
      'Audit history',
      'Service health',
    ]) {
      await admin.getByRole('link', { name, exact: true }).click();
      await expect(admin.getByRole('heading', { level: 1 })).toHaveCount(1);
      await expect(admin.getByRole('alert')).toHaveCount(0);
    }
    // Exercise a real, reversible operation on this test customer's household only.
    await admin.getByRole('link', { name: 'Households', exact: true }).click();
    await admin.getByLabel('Search records', { exact: true }).fill(householdName);
    await expect(admin.getByRole('button', { name: 'View', exact: true })).toHaveCount(1);
    await admin.getByRole('button', { name: 'View', exact: true }).click();
    await admin.getByRole('button', { name: 'Suspend household', exact: true }).click();
    await admin.getByLabel('Reason', { exact: true }).fill('Isolated phase 3 access restriction');
    await admin.getByLabel('Type SUSPEND to confirm').fill('SUSPEND');
    await admin.getByLabel('Confirm your password').fill(PASSWORD);
    await admin.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(admin.getByRole('dialog')).toHaveCount(0);
    await setSubscription(customerEmail, 'expired');
    await page.goto('/support');
    await page.getByRole('button', { name: 'New ticket' }).click();
    await page.getByLabel('Subject', { exact: true }).fill('Private account question');
    await page
      .getByLabel('Message', { exact: true })
      .fill('Private customer fixture content <script>not executable</script>');
    await page.getByRole('button', { name: 'Send ticket', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Private account question' })).toBeVisible();
    const ticketId = new URL(page.url()).searchParams.get('ticket')!;
    const founderAlert = await deliveredMail(
      founder.email,
      'Your FamFin support conversation has an update',
    );
    expect(founderAlert.Text).toContain(`/admin/support?ticket=${ticketId}`);
    expect(founderAlert.Text).not.toMatch(/Private account question|fixture content|<script>/);
    await admin.goto(`/admin/support?ticket=${ticketId}`);
    await expect(
      admin.getByText('Private customer fixture content <script>not executable</script>', {
        exact: true,
      }),
    ).toBeVisible();
    await admin.getByLabel('Message', { exact: true }).fill('Private founder fixture answer');
    await admin.getByLabel('Message', { exact: true }).press('Tab');
    await expect(admin.getByRole('button', { name: 'Send reply' })).toBeFocused();
    await admin.keyboard.press('Enter');
    await expect(admin.getByText('Awaiting customer', { exact: true })).toBeVisible();
    const customerAlert = await deliveredMail(
      customerEmail,
      'Your FamFin support conversation has an update',
    );
    expect(customerAlert.Text).toContain(`/support?ticket=${ticketId}`);
    expect(customerAlert.Text).not.toContain('Private founder fixture answer');
    await admin.getByRole('button', { name: 'Mark resolved', exact: true }).click();
    await expect(admin.getByText('Resolved', { exact: true })).toBeVisible();
    await page.reload();
    await page.getByLabel('Message', { exact: true }).fill('Reopening my private ticket');
    await page.getByRole('button', { name: 'Send reply' }).click();
    await expect(page.getByText('Open', { exact: true })).toBeVisible();
    // Both active and restricted customers must see only their own conversations.
    const stranger = await ApiUser.signUp({ name: 'Other Customer' });
    expect((await stranger.call('GET', `/support/tickets/${ticketId}`)).status).toBe(404);
    expect(
      (
        await stranger.call('POST', `/support/tickets/${ticketId}/messages`, {
          body: 'Wrong account',
        })
      ).status,
    ).toBe(404);

    await admin.goto('/admin/announcements');
    await admin.getByRole('button', { name: 'New announcement' }).click();
    const title = `Isolated product announcement ${Date.now()}`;
    await admin.getByLabel('Title', { exact: true }).fill(title);
    await admin
      .getByLabel('Message (plain text)')
      .fill('Plain-text product announcement from an isolated test.');
    await admin.getByRole('checkbox').check();
    await admin.getByRole('button', { name: 'Save draft', exact: true }).click();
    await admin.getByRole('button', { name: 'Preview saved draft' }).click();
    await expect(admin.getByRole('dialog')).toBeVisible();
    await expect(admin.getByLabel('Founder password to confirm')).toBeFocused();
    // Check the dialog's keyboard cycle, including reverse Tab from the password field.
    await admin.getByLabel('Founder password to confirm').press('Shift+Tab');
    await expect(admin.getByRole('button', { name: 'Close dialog' })).toBeFocused();
    await admin.keyboard.press('Shift+Tab');
    await expect(admin.getByLabel('Founder password to confirm')).toBeFocused();
    // With confirmation disabled, the close button and password field are the focus cycle.
    await admin.keyboard.press('Tab');
    await expect(admin.getByRole('button', { name: 'Close dialog' })).toBeFocused();
    await admin.keyboard.press('Tab');
    await expect(admin.getByLabel('Founder password to confirm')).toBeFocused();
    for (const theme of ['light', 'dark'])
      for (const width of [1440, 390]) {
        await admin.setViewportSize({ width, height: 900 });
        await admin.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
        expect(await admin.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
      }
    await admin.screenshot({
      path: info.outputPath('real-announcement-preview-mobile-dark.png'),
      fullPage: true,
    });
    await admin.getByLabel('Founder password to confirm').fill(PASSWORD);
    await admin.getByRole('button', { name: 'Confirm publication' }).click();
    await expect(admin.getByRole('dialog')).toHaveCount(0);
    await expect(admin.getByText('published', { exact: true })).toBeVisible();
    const productMail = await deliveredMail(customerEmail, title);
    expect(productMail.Text).toContain('Plain-text product announcement');
    expect(productMail.Text).not.toContain('<img');
    const unsubscribe = /http:\/\/[^\s]+\/unsubscribe#[^\s]+/.exec(productMail.Text)?.[0];
    expect(unsubscribe).toBeTruthy();
    await page.goto('/updates');
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
    await page.getByRole('button', { name: `Dismiss ${title}` }).click();
    await expect(page.getByRole('heading', { name: title, exact: true })).toHaveCount(0);
    await page.goto(unsubscribe!);
    await page.getByRole('button', { name: 'Confirm unsubscribe' }).click();
    await expect(page.getByRole('status')).toContainText('You are unsubscribed');
    await page.goto('/settings');
    await expect(
      page.getByRole('checkbox', { name: 'Product updates', exact: true }),
    ).not.toBeChecked();
    await expect(page.getByText('Always on', { exact: true })).toBeVisible();
    await admin.getByRole('button', { name: 'Cancel publication' }).click();
    await expect(admin.getByText('canceled', { exact: true })).toBeVisible();
    await admin.getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(admin.getByText('archived', { exact: true })).toBeVisible();
    const audit = await withDb((c) =>
      c.query('SELECT action,metadata FROM audit_events WHERE target_id=$1', [ticketId]),
    );
    expect(audit.rows.some((r) => r.action === 'admin.support.read')).toBe(true);
    expect(JSON.stringify(audit.rows)).not.toContain('Private customer fixture content');
    expect(errors).toEqual([]);
    // On a phone, Log out lives under More; the sidebar has it at desktop width.
    await admin.setViewportSize({ width: 1440, height: 900 });
    await admin.getByRole('button', { name: 'Log out', exact: true }).click();
    await admin
      .getByRole('dialog', { name: 'Log out?' })
      .getByRole('button', { name: 'Log out' })
      .click();
    await expect(admin.getByRole('heading', { name: 'Founder sign-in' })).toBeVisible();
  } finally {
    await adminContext.close();
    const revoke = spawnSync(
      process.execPath,
      ['scripts/platform-owner.mjs', 'revoke', founder.email, 'Isolated phase 3 browser teardown'],
      { env: process.env, encoding: 'utf8' },
    );
    expect(revoke.status, 'synthetic founder grant revoked during teardown').toBe(0);
  }
});
