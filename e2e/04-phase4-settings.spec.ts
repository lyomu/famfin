import { expect, test } from './fixtures.js';
import { signUpViaUi } from './helpers.js';

test.describe('Phase 4 settings', () => {
  test('profile, notification toggles and household name persist; billing is always on; storage stays clean', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => {
      errors.push(`native dialog: ${d.type()}`);
      void d.dismiss();
    });
    await signUpViaUi(page);

    await page.getByRole('link', { name: 'Settings' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
    await expect(page.getByLabel('Email')).toHaveAttribute('readonly', '');

    // Profile: invalid then valid
    await page.getByLabel('Full name').fill('');
    await page.getByRole('button', { name: 'Save profile' }).click();
    await expect(page.getByLabel('Full name')).toHaveJSProperty('validity.valid', false);
    await page.getByLabel('Full name').fill('Grace Wanjiru');
    await page.getByRole('button', { name: 'Save profile' }).click();
    await expect(page.locator('p[role=status]')).toBeVisible();

    // Notifications: the three optional toggles; billing/security has no checkbox
    const bills = page.getByRole('checkbox', { name: /bill reminders/i });
    const product = page.getByRole('checkbox', { name: 'Product updates' });
    await expect(bills).toBeChecked();
    await expect(product).not.toBeChecked();
    await expect(page.getByText('Always on', { exact: true })).toBeVisible();
    await expect(page.getByRole('checkbox')).toHaveCount(3);
    await bills.click();
    await expect(bills).not.toBeChecked();
    await expect(bills).toBeEnabled();
    await product.click();
    await expect(product).toBeChecked();
    await expect(page.locator('p[role=status]')).toBeVisible();

    // Household rename (owner)
    await page.getByLabel('Household name').fill('Wanjiru home');
    await page.getByRole('button', { name: 'Save household' }).click();
    await expect(page.locator('#household-switch')).toContainText('Wanjiru home');

    // D10 personal data export: downloads JSON, authenticated, no native dialog
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download my data' }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('famfin-my-data.json');
    await expect(page.locator('p[role=status]')).toContainText('export is ready');

    // Persisted server-side: survives a reload
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: /bill reminders/i })).not.toBeChecked();
    await expect(page.getByRole('checkbox', { name: 'Product updates' })).toBeChecked();
    await expect(page.getByLabel('Full name')).toHaveValue('Grace Wanjiru');
    await expect(page.getByLabel('Household name')).toHaveValue('Wanjiru home');

    const storage = await page.evaluate(() => ({
      local: Object.keys(localStorage),
      session: Object.keys(sessionStorage),
    }));
    expect(storage.local.every((k) => /theme/i.test(k))).toBe(true);
    expect(storage.session).toEqual([]);
    expect(errors).toEqual([]);
  });
});
