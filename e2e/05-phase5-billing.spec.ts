import { expect, test } from './fixtures.js';
import { signUpViaUi } from './helpers.js';

test('owner sees API plans, validates phone, and waits for verified local fake payment', async ({
  page,
}) => {
  test.setTimeout(100_000);
  await signUpViaUi(page);
  await page.getByRole('link', { name: 'Billing' }).click();
  await expect(page.getByRole('heading', { name: 'Billing', level: 1 })).toBeVisible();
  await expect(page.getByText('Local fake provider — no real charge')).toBeVisible();
  await expect(page.getByText(/KES 299.*30 days/)).toBeVisible();
  await expect(page.getByText(/KES 2,999.*365 days/)).toBeVisible();
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of ['light', 'dark'] as const) {
      if ((await page.locator('html').getAttribute('data-theme')) !== theme)
        await page.getByRole('button', { name: 'Toggle theme' }).click();
      await expect(page.getByRole('heading', { name: 'Billing', level: 1 })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      await page.screenshot({
        path: join(tmpdir(), `famfin-p5-billing-${width}-${theme}.png`),
        fullPage: true,
      });
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByLabel('Billing mobile number').fill('bad');
  await expect(page.getByText('Enter a Kenyan mobile number.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Request M-Pesa prompt' })).toBeDisabled();
  await page.getByLabel('Billing mobile number').fill('0700000000');
  await page.getByRole('button', { name: 'Request M-Pesa prompt' }).click();
  await expect(page.getByRole('heading', { name: 'Check your phone' })).toBeVisible();
  await expect(page.getByText('Payment pending. Awaiting independent verification.')).toBeVisible();
  await expect(page.getByText('Payment succeeded — verified and paid.')).toBeVisible({
    timeout: 80_000,
  });
  await expect(page.getByText(/receipt FA\*\*\*/)).toBeVisible();
  await expect(page.getByText('State: active')).toBeVisible();
  const cancelButton = page.getByRole('button', { name: 'Cancel at period end' });
  await cancelButton.click();
  const dialog = page.getByRole('dialog', { name: 'Cancel subscription?' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Close dialog' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(cancelButton).toBeFocused();
});
import { tmpdir } from 'node:os';
import { join } from 'node:path';
