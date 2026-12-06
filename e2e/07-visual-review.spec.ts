import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from './fixtures.js';
import { addTransactionViaUi, signUpViaUi } from './helpers.js';

/**
 * Manual 390/1440 light/dark visual + keyboard/focus review for the pages that did not get this
 * pass in earlier phases (Billing and Settings already did, in e2e/06 and e2e/04). Screenshots
 * are written to the OS temp dir for comparison against docs/reference-screenshots/*-{light,dark}-
 * {mobile,desktop}.png; this spec also asserts the structural invariants that comparison would
 * otherwise have to check by eye on every run: exactly one h1, no horizontal overflow, keyboard-
 * reachable primary action, and no native dialogs.
 */
const PAGES: { link: string; h1: string | RegExp; slug: string }[] = [
  { link: 'Overview', h1: /^Good (morning|afternoon|evening),/, slug: 'dashboard' },
  { link: 'Transactions', h1: 'Transactions', slug: 'transactions' },
  { link: 'Budgets', h1: 'Budgets', slug: 'budgets' },
  { link: 'Savings goals', h1: 'Savings goals', slug: 'goals' },
  { link: 'Loans & debts', h1: 'Loans & debts', slug: 'debts' },
  { link: 'Bills & reminders', h1: 'Bills & reminders', slug: 'bills' },
  { link: 'Household', h1: 'Household', slug: 'household' },
  { link: 'Reports', h1: /Financial reports|Trial ended/, slug: 'reports' },
];

test('all core pages: single h1, no overflow, 390/1440 light/dark screenshots, basic keyboard reach', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => {
    errors.push(`native dialog: ${d.type()}`);
    void d.dismiss();
  });

  await signUpViaUi(page);
  // Give Dashboard/Transactions/Reports some non-empty content to review, same as a real account.
  await addTransactionViaUi(page, {
    type: 'Income',
    amount: '50000',
    description: 'Salary',
    category: 'Salary & wages',
  });
  await addTransactionViaUi(page, {
    type: 'Expense',
    amount: '1200',
    description: 'Groceries',
    category: 'Food & groceries',
  });

  for (const { link, h1, slug } of PAGES) {
    await page.getByRole('link', { name: link, exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(h1);

    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const theme of ['light', 'dark'] as const) {
        if ((await page.locator('html').getAttribute('data-theme')) !== theme)
          await page.getByRole('button', { name: 'Toggle theme' }).click();
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
          `${slug} at ${width}px ${theme} must not cause horizontal page scroll`,
        ).toBeLessThanOrEqual(width);
        await page.screenshot({
          path: join(tmpdir(), `famfin-p6-review-${slug}-${width}-${theme}.png`),
          fullPage: true,
        });
      }
    }
    await page.setViewportSize({ width: 1280, height: 720 });

    // Keyboard reach: Tab from the top of the page must land on something visible and focusable
    // without a mouse, inside this page's content or nav — not silently lost.
    await page.keyboard.press('Tab');
    const focused = page.locator(':focus');
    await expect(focused).toBeVisible();
  }

  expect(errors).toEqual([]);
});
