import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.js';
import { ApiUser, inviteLink, signUpViaUi, withDb } from './helpers.js';

/** Structural a11y invariants: one main landmark, one h1, every control has an accessible name, no overflow. */
async function a11yBasics(page: Page) {
  await expect(page.getByRole('main')).toHaveCount(1);
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  const unnamed = await page.evaluate(() => {
    const bad: string[] = [];
    const sel = 'button, a[href], input:not([type=hidden]), select, textarea, [role=button]';
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(sel))) {
      if (el.getAttribute('aria-hidden') === 'true' || el.offsetParent === null) continue;
      const labelled =
        el.getAttribute('aria-label') ||
        el.getAttribute('aria-labelledby') ||
        el.getAttribute('title') ||
        (el as HTMLInputElement).labels?.length ||
        el.textContent?.trim();
      if (!labelled) bad.push(el.outerHTML.slice(0, 100));
    }
    return bad;
  });
  expect(unnamed, 'interactive elements without an accessible name').toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

/** Tab through the page: every stop must be visible with a focus indicator; the walk ends where focus leaves the page. */
async function keyboardWalk(page: Page, minStops = 5, steps = 40) {
  let stops = 0;
  for (let i = 0; i < steps; i++) {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(300); // let focus transitions settle
    const res = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return 'end';
      const w = window as unknown as { __prev?: Element };
      // A native date input has several tab stops (month, day, year, picker) on one element: check it once.
      const sameNative = w.__prev === el && (el as HTMLInputElement).type === 'date';
      w.__prev = el;
      if (sameNative) return 'ok';
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      const ring =
        (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || cs.boxShadow !== 'none';
      return r.width > 0 && r.height > 0 && ring
        ? 'ok'
        : `FAIL ${el.outerHTML.slice(0, 120)} outline=${cs.outlineStyle}/${cs.outlineWidth} shadow=${cs.boxShadow}`;
    });
    if (res === 'end') break;
    expect(res, `Tab stop ${i + 1}`).toBe('ok');
    stops++;
  }
  expect(stops, 'page has a keyboard tab order').toBeGreaterThanOrEqual(minStops);
}

test('Contributor: can add data, cannot manage the household; accessible', async ({ page }) => {
  const email = await signUpViaUi(page, { household: 'Mine' });
  const owner = await ApiUser.signUp({ household: 'Their house' });
  await owner.call('POST', '/household/invite', { email, role: 'contributor' });
  const link = new URL(await inviteLink(email));
  await page.goto(`${link.pathname}${link.search}`);
  await page.getByRole('button', { name: 'Accept invitation' }).click();
  await page.locator('#household-switch').selectOption({ label: 'Their house' });

  await page.getByRole('link', { name: 'Transactions' }).click();
  await expect(page.getByRole('button', { name: 'Add transaction' })).toBeVisible();
  await a11yBasics(page);
  await keyboardWalk(page);

  await page.getByRole('link', { name: 'Household', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Household', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Invite member' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Rename household' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Pending invitations' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: /Ownership/ })).toHaveCount(0);
  await a11yBasics(page);
  await keyboardWalk(page);
});

test('past_due: household is read-only with a notice, billing explains it; accessible', async ({
  page,
}) => {
  const email = await signUpViaUi(page);
  await withDb((c) =>
    c.query(
      `UPDATE subscriptions SET status = 'past_due'::"SubscriptionStatus",
         current_period_end = now() - interval '1 day', grace_ends_at = now() + interval '2 days'
       WHERE household_id IN (SELECT household_id FROM household_members m JOIN users u ON u.id = m.user_id
         WHERE u.email = $1 AND m.role = 'owner')`,
      [email],
    ),
  );
  await page.reload();
  await expect(
    page.getByText('Your household is read-only while payment is overdue.'),
  ).toBeVisible();

  await page.getByRole('link', { name: 'Transactions' }).click();
  await expect(page.getByRole('heading', { name: 'Transactions', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add transaction' })).toHaveCount(0);
  await a11yBasics(page);
  await keyboardWalk(page);

  // The notice link is keyboard operable and leads to the explanation.
  await page.getByRole('link', { name: 'Review billing' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Billing', level: 1 })).toBeVisible();
  await expect(page.getByText('Read only during the 3 day grace period.')).toBeVisible();
  await a11yBasics(page);
  // Starts after the focused notice link, so fewer controls remain.
  await keyboardWalk(page, 3);
});
