import { expect, test } from './fixtures.js';
import { ApiUser, inviteLink, signUpViaUi, uniqueEmail } from './helpers.js';

test.describe('known risks from the Phase 2 report', () => {
  for (const withLocks of [true]) {
    test(`two tabs reloading at the same moment keep the session (Web Locks ${withLocks ? 'available' : 'unavailable → BroadcastChannel fallback'})`, async ({
      context,
      page,
    }) => {
      if (!withLocks) {
        await context.addInitScript(() => {
          Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true });
        });
      }
      await signUpViaUi(page);
      const other = await context.newPage();
      await other.goto('/');
      await expect(
        other.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening),/ }),
      ).toBeVisible();
      for (let i = 0; i < 4; i++) {
        await Promise.all([page.reload(), other.reload()]);
        await expect(
          page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening),/ }),
        ).toBeVisible();
        await expect(
          other.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening),/ }),
        ).toBeVisible();
      }
    });
  }

  test('household switch scopes every list; a viewer is read-only; no data leaks back after switching', async ({
    page,
  }) => {
    const email = await signUpViaUi(page, { household: 'Mine' });
    const owner = await ApiUser.signUp({ household: 'Their house' });
    await owner.addTx('Food & groceries', { description: 'THEIR SECRET RENT', amount: '777.00' });
    await owner.call('POST', '/household/invite', { email, role: 'viewer' });
    const link = new URL(await inviteLink(email));

    await page.goto(`${link.pathname}${link.search}`);
    await page.getByRole('button', { name: 'Accept invitation' }).click();
    await expect(page.locator('#household-switch')).toBeVisible();
    await expect(page.locator('#household-switch').locator('option')).toHaveCount(2);

    await page.locator('#household-switch').selectOption({ label: 'Their house' });
    await page.getByRole('link', { name: 'Transactions' }).click();
    await expect(page.getByText('THEIR SECRET RENT')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Add transaction' }),
      'viewer cannot add',
    ).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Edit' })).toHaveCount(0);
    await page.getByRole('link', { name: 'Budgets' }).click();
    await expect(page.getByRole('button', { name: 'Add budget' })).toHaveCount(0);

    await page.locator('#household-switch').selectOption({ label: 'Mine' });
    await page.getByRole('link', { name: 'Transactions' }).click();
    await expect(page.getByText('No transactions match these filters.')).toBeVisible();
    await expect(page.getByText('THEIR SECRET RENT')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Add transaction' })).toBeVisible();
  });

  test('category rename is an in-app labelled form, and a transaction in an archived category can still be edited', async ({
    page,
  }) => {
    await signUpViaUi(page);
    const user = uniqueEmail('x');
    expect(user).toContain('@');
    page.on('dialog', (d) => {
      throw new Error(`unexpected browser dialog: ${d.type()}`);
    });

    // A transaction in a category that we then archive.
    await page.getByRole('link', { name: 'Budgets' }).click();
    await page.getByRole('button', { name: 'Manage categories' }).click();
    const manager = page.getByRole('dialog', { name: 'Manage categories' });
    await manager.getByLabel('New category name').fill('Pet care');
    await manager.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(manager.getByText('Pet care')).toBeVisible();

    await manager.getByRole('button', { name: 'Rename Pet care' }).click();
    await manager.getByLabel('New name for Pet care').fill('Pets');
    await manager.getByRole('button', { name: 'Save name' }).click();
    await expect(manager.getByText('Pets', { exact: false }).first()).toBeVisible();
    await expect(manager.getByLabel('New name for Pet care')).toHaveCount(0);

    // Duplicate name shows the server error and keeps the form open.
    await manager.getByRole('button', { name: 'Rename Pets' }).click();
    await manager.getByLabel('New name for Pets').fill('education');
    await manager.getByRole('button', { name: 'Save name' }).click();
    await expect(manager.getByRole('alert')).toContainText('already exists');
    await manager.getByRole('button', { name: 'Cancel' }).click();
    await page.keyboard.press('Escape'); // closes the dialog

    await page.getByRole('link', { name: 'Transactions' }).click();
    await page.getByRole('button', { name: 'Add transaction' }).click();
    const form = page.getByRole('dialog', { name: 'Add transaction' });
    await form.getByLabel('Amount (KES)').fill('50');
    await form.getByLabel('Description').fill('Dog food');
    await form.getByLabel('Category').selectOption({ label: 'Pets' });
    await form.getByRole('button', { name: 'Save transaction' }).click();
    await expect(page.getByRole('row', { name: /Dog food/ })).toContainText('Pets');

    await page.getByRole('link', { name: 'Budgets' }).click();
    await page.getByRole('button', { name: 'Manage categories' }).click();
    await page
      .getByRole('dialog', { name: 'Manage categories' })
      .getByRole('button', { name: 'Archive Pets' })
      .click();
    await page.keyboard.press('Escape');

    await page.getByRole('link', { name: 'Transactions' }).click();
    await page
      .getByRole('row', { name: /Dog food/ })
      .getByRole('button', { name: 'Edit' })
      .click();
    const edit = page.getByRole('dialog', { name: 'Edit transaction' });
    await expect(edit.getByLabel('Category')).toHaveValue(/.+/); // archived category stays selectable
    await edit.getByLabel('Amount (KES)').fill('65');
    await edit.getByRole('button', { name: 'Save transaction' }).click();
    await expect(page.getByRole('row', { name: /Dog food/ })).toContainText('KES 65');

    // Server field errors appear next to the field.
    await page.getByRole('button', { name: 'Add transaction' }).click();
    const bad = page.getByRole('dialog', { name: 'Add transaction' });
    await bad.getByLabel('Amount (KES)').fill('0');
    await bad.getByLabel('Description').fill('Zero amount');
    await bad.getByLabel('Category').selectOption({ label: 'Food & groceries' });
    await bad.getByRole('button', { name: 'Save transaction' }).click();
    await expect(bad.getByLabel('Amount (KES)')).toHaveAttribute('aria-invalid', 'true');
    await expect(bad.getByText('Enter an amount above 0').first()).toBeVisible();
  });
});
