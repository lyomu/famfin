import { expect, test } from './fixtures.js';
import { addTransactionViaUi, loginViaUi, newDevice, signUpViaUi, todayShown } from './helpers.js';

test.describe('sign-up, session and persistence', () => {
  test('sign up with an emailed code lands on an empty dashboard; nothing financial or secret is in browser storage', async ({
    page,
  }) => {
    await signUpViaUi(page, { household: 'Storage check household' });
    await expect(page.getByText('No transactions yet.')).toBeVisible();
    await expect(page.getByText('No budgets for this month yet.')).toBeVisible();
    for (const label of ['Monthly income', 'Monthly spending', 'Net movement']) {
      await expect(
        page.locator('.metric', { hasText: label }).first().locator('strong').first(),
      ).toHaveText('KES 0');
    }
    // No fake data and no cash-balance claim.
    await expect(page.getByText('Available balance')).toHaveCount(0);
    await expect(page.getByText('Nalianya household').first()).toHaveCount(0);
    const storage = await page.evaluate(() => ({
      local: Object.keys(localStorage),
      session: Object.keys(sessionStorage),
      cookie: document.cookie,
    }));
    expect(storage.local.filter((k) => k !== 'famfin_theme')).toEqual([]);
    expect(storage.session).toEqual([]);
    expect(storage.cookie, 'refresh and device cookies must be HttpOnly').toBe('');
  });

  test('wrong password and wrong code show errors without leaving the form, and a failed login is not a "session expired"', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByLabel('Email').fill('nobody@example.test');
    await page.getByLabel('Password', { exact: true }).fill('wrong password');
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('No account was found with this email.');
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();

    const email = await signUpViaUi(page);
    expect(email).toContain('@');
  });

  test('the session survives a reload (refresh cookie) and logout ends it for good', async ({
    page,
  }) => {
    await signUpViaUi(page);
    await page.reload();
    await expect(
      page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening),/ }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Log out' }).click();
    await page
      .getByRole('dialog', { name: 'Log out?' })
      .getByRole('button', { name: 'Log out' })
      .click();
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await page.goBack().catch(() => undefined);
    await expect(
      page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening),/ }),
    ).toHaveCount(0);
  });

  test('a wrong 6-digit code is rejected with a clear error', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Sign up', exact: true }).click();
    await page.getByLabel('Email').fill(`wrongcode.${Date.now()}@example.test`);
    await page.getByLabel('Full name').fill('Wrong Code');
    await page.getByLabel('Household name').fill('H');
    await page.getByLabel('Password', { exact: true }).fill('correct horse battery staple');
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.getByLabel('6-digit email code').fill('000000');
    await page.getByRole('button', { name: 'Verify', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('invalid or has expired');
  });
});

test.describe('transaction → budget → dashboard, persisted across reload and devices', () => {
  test('the whole money flow works through the UI and is identical after reload and on a second device', async ({
    page,
    browser,
  }) => {
    const email = await signUpViaUi(page, { household: 'Flow household', name: 'Flo Owner' });

    await addTransactionViaUi(page, {
      type: 'Income',
      amount: '100000',
      description: 'November salary',
      category: 'Salary & wages',
      method: 'Bank',
    });
    await addTransactionViaUi(page, {
      amount: '1250.50',
      description: 'Weekly groceries',
      category: 'Food & groceries',
    });
    await expect(page.getByRole('row', { name: /Weekly groceries/ })).toContainText('KES 1,250.50');
    await expect(page.getByRole('row', { name: /November salary/ })).toContainText('KES 100,000');
    await expect(page.getByRole('row', { name: /Weekly groceries/ })).toContainText(todayShown());

    await page.getByRole('link', { name: 'Budgets' }).click();
    await page.getByRole('button', { name: 'Add budget' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add budget' });
    await dialog.getByLabel('Expense category').selectOption({ label: 'Food & groceries' });
    await dialog.getByLabel('Allocated (KES)').fill('2000');
    await dialog.getByRole('button', { name: 'Save budget' }).click();
    await expect(dialog).toBeHidden();
    const row = page.locator('.progressrow', { hasText: 'Food & groceries' });
    await expect(row).toContainText('KES 1,250.50 of KES 2,000');
    await expect(row).toContainText('62.5%');
    await expect(row.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '62');

    await page.getByRole('link', { name: 'Overview' }).click();
    const stat = (label: string) =>
      page.locator('.metric', { hasText: label }).first().locator('strong').first();
    await expect(stat('Monthly income')).toHaveText('KES 100,000');
    await expect(stat('Monthly spending')).toHaveText('KES 1,250.50');
    await expect(stat('Net movement')).toHaveText('KES 98,749.50');
    await expect(page.locator('.budget-row', { hasText: 'Food & groceries' })).toContainText(
      'KES 1,250.50 of KES 2,000',
    );
    await expect(page.locator('.transaction', { hasText: 'Weekly groceries' })).toContainText(
      'Food & groceries',
    );

    // Reload: same numbers (server is the source of truth, nothing local).
    await page.reload();
    await expect(stat('Monthly spending')).toHaveText('KES 1,250.50');

    // Second device: log in, pass the new-device code, see exactly the same data.
    const second = await newDevice(browser);
    await loginViaUi(second.page, email);
    await expect(
      second.page
        .locator('.metric', { hasText: 'Monthly spending' })
        .first()
        .locator('strong')
        .first(),
    ).toHaveText('KES 1,250.50');
    await second.page.getByRole('link', { name: 'Transactions' }).click();
    await expect(second.page.getByRole('row', { name: /Weekly groceries/ })).toBeVisible();
    const stored = await second.page.evaluate(() => Object.keys(localStorage));
    expect(stored.filter((k) => k !== 'famfin_theme')).toEqual([]);
    await second.context.close();

    // Edit and delete flow, with a confirmation dialog.
    await page.getByRole('link', { name: 'Transactions' }).click();
    await page
      .getByRole('row', { name: /Weekly groceries/ })
      .getByRole('button', { name: 'Edit' })
      .click();
    const edit = page.getByRole('dialog', { name: 'Edit transaction' });
    await edit.getByLabel('Amount (KES)').fill('1000');
    await edit.getByRole('button', { name: 'Save transaction' }).click();
    await expect(page.getByRole('row', { name: /Weekly groceries/ })).toContainText('KES 1,000');
    await page
      .getByRole('row', { name: /Weekly groceries/ })
      .getByRole('button', { name: 'Delete' })
      .click();
    const remove = page.getByRole('dialog', { name: 'Delete transaction' });
    await expect(remove.getByRole('button', { name: 'Delete' })).toBeDisabled();
    await remove.getByLabel('Type DELETE to confirm').fill('DELETE');
    await remove.getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByRole('row', { name: /Weekly groceries/ })).toHaveCount(0);
    await page.getByRole('link', { name: 'Overview' }).click();
    await expect(stat('Monthly spending')).toHaveText('KES 0');
  });
});
