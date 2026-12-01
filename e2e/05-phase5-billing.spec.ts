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
});
