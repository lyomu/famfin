import { expect, test } from './fixtures.js';
import { inviteLink, newDevice, PASSWORD, signUpViaUi } from './helpers.js';

test('owner offers an ownership transfer in the UI; the named member accepts it and the roles swap', async ({
  page,
  browser,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => {
    errors.push(`native dialog: ${d.type()}`);
    void d.dismiss();
  });

  // Owner and a second user, each with their own account and household first.
  await signUpViaUi(page, { household: 'Rights owner house', name: 'Olivia Owner' });
  const second = await newDevice(browser);
  const adminEmail = await signUpViaUi(second.page, {
    household: 'Alex own house',
    name: 'Alex Admin',
  });

  // Owner invites Alex as Administrator through the real form; Alex accepts and switches over.
  await page.getByRole('link', { name: 'Household', exact: true }).click();
  await page.getByRole('button', { name: 'Invite member' }).click();
  await page.getByLabel('Email').fill(adminEmail);
  await page.getByLabel('Role').selectOption('administrator');
  await page.getByRole('button', { name: 'Send invitation' }).click();
  const link = new URL(await inviteLink(adminEmail));
  await second.page.goto(`${link.pathname}${link.search}`);
  await second.page.getByRole('button', { name: 'Accept invitation' }).click();
  await second.page.locator('#household-switch').selectOption({ label: 'Rights owner house' });
  await second.page.getByRole('link', { name: 'Household', exact: true }).click();
  await expect(second.page.getByRole('heading', { name: 'Household', level: 1 })).toBeVisible();
  // A non-owner never sees the Owner-only ownership/closure controls.
  await expect(second.page.getByText('Danger zone', { exact: true })).toHaveCount(0);

  // Owner offers the transfer: wrong password is refused with an in-form error and stays open.
  await page.reload();
  await page.getByText('Danger zone').click();
  await page.getByRole('button', { name: 'Transfer ownership' }).click();
  await page.getByLabel('New owner').selectOption({ label: `Alex Admin (${adminEmail})` });
  await page.getByLabel('Current password').fill('definitely not the password');
  await page.getByRole('button', { name: 'Offer ownership' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByLabel('Current password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Offer ownership' }).click();
  await expect(page.getByText('Transfer pending')).toBeVisible();
  await expect(page.getByText('Offered to Alex Admin')).toBeVisible();

  // Alex sees the offer and accepts.
  await second.page.reload();
  await expect(
    second.page.getByRole('heading', { name: 'Ownership transfer offered to you' }),
  ).toBeVisible();
  await second.page.getByRole('button', { name: 'Accept and become Owner' }).click();
  await expect(second.page.getByText('Danger zone', { exact: true })).toBeVisible();

  // The former owner is now an Administrator and no longer sees the Owner-only controls.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Household', level: 1 })).toBeVisible();
  await expect(page.getByText('Danger zone', { exact: true })).toHaveCount(0);

  // Settings: personal erasure request is recorded once and then shows as pending.
  await second.page.getByRole('link', { name: 'Settings' }).click();
  await second.page.getByRole('button', { name: 'Request account erasure' }).click();
  await expect(second.page.getByText('Your erasure request is pending review.')).toBeVisible();

  await second.context.close();
  expect(errors).toEqual([]);
});
