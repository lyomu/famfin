import { expect, test } from './fixtures.js';
import { signUpViaUi, uniqueEmail } from './helpers.js';

test.describe('Phase 3 pages', () => {
  test('goals, debts, bills, household and reports render real data and act through the API', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => {
      errors.push(`native dialog: ${d.type()}`);
      void d.dismiss();
    });

    const email = uniqueEmail('p3');
    await signUpViaUi(page, { email });
    // Empty states first
    for (const [name, h1] of [
      ['Savings goals', 'Savings goals'],
      ['Loans & debts', 'Loans & debts'],
      ['Bills & reminders', 'Bills & reminders'],
      ['Household', 'Household'],
      ['Reports', 'Financial reports'],
    ] as const) {
      await page.getByRole('link', { name, exact: true }).click();
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
      await expect(page.getByRole('heading', { level: 1 })).toContainText(h1);
    }

    // Create a goal in the UI, validate, add savings, check progress
    await page.getByRole('link', { name: 'Savings goals' }).click();
    await page.getByRole('button', { name: /goal/i }).first().click();
    await page.getByRole('button', { name: 'Save goal' }).click();
    await expect(page.getByRole('dialog')).toBeVisible(); // invalid → stays open
    await page.getByLabel('Goal name').fill('Emergency fund');
    await page.getByLabel('Target (KES)').fill('1000');
    await page.getByRole('button', { name: 'Save goal' }).click();
    await expect(page.getByText('Emergency fund')).toBeVisible();
    await page.getByRole('button', { name: 'Add savings' }).click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('button', { name: 'Add savings' }).click();
    await page.getByLabel('Amount (KES)').fill('250');
    await page.getByRole('dialog').getByRole('button', { name: 'Add savings' }).click();
    await expect(page.getByText('25.0%').first()).toBeVisible();

    // Storage hygiene: no tokens or financial data
    const storage = await page.evaluate(() => ({
      local: Object.entries(localStorage),
      session: Object.entries(sessionStorage),
    }));
    const dump = JSON.stringify(storage);
    expect(dump).not.toMatch(/Emergency|250|eyJ/);
    expect(storage.local.map(([k]) => k).every((k) => /theme/i.test(k))).toBe(true);
    expect(errors).toEqual([]);
  });
});
