import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';

async function textContrast(page: Page) {
  return page
    .locator(
      '.communications p.sub, .communications time, .communications .field label, .modal p, .modal .field label',
    )
    .evaluateAll((elements) =>
      elements
        .filter((e) => (e as HTMLElement).offsetParent !== null)
        .map((element) => {
          const rgb = (value: string) => value.match(/[\d.]+/g)!.map(Number);
          let background = [255, 255, 255],
            remaining = 1,
            accumulated = [0, 0, 0];
          for (let current: Element | null = element; current; current = current.parentElement) {
            const color = rgb(getComputedStyle(current).backgroundColor),
              alpha = color[3] ?? 1;
            accumulated = accumulated.map((v, i) => v + color[i]! * alpha * remaining);
            remaining *= 1 - alpha;
            if (!remaining) break;
          }
          background = background.map((v, i) => accumulated[i]! + v * remaining);
          const foreground = rgb(getComputedStyle(element).color);
          const luminance = (color: number[]) =>
            color
              .slice(0, 3)
              .map((v) => {
                const c = v / 255;
                return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
              })
              .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
          const a = luminance(foreground),
            b = luminance(background);
          return {
            text: element.textContent?.slice(0, 50),
            ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
          };
        }),
    );
}
test('support and announcement small text contrast, accessible labels and keyboard dialog cycle', async ({
  page,
}) => {
  const id = '11111111-1111-4111-8111-111111111111',
    at = '2026-12-05T08:00:00Z';
  const row = {
    id,
    title: 'Accessible announcement',
    body: 'Readable preview text.',
    status: 'draft',
    emailEnabled: false,
    version: 1,
    startsAt: at,
    expiresAt: '2030-01-01T08:00:00Z',
    publishedAt: null,
    createdAt: at,
    updatedAt: at,
    createdBy: id,
  };
  await page.route('**/api/v1/admin/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    let data: unknown;
    if (path.endsWith('/auth/refresh')) data = { accessToken: 'a11y-ui-fixture' };
    else if (path.endsWith('/auth/me'))
      data = {
        id,
        fullName: 'Accessibility Fixture',
        email: 'fixture@example.test',
        role: 'platform_owner',
      };
    else if (path.endsWith('/support')) data = { items: [], total: 0, page: 1, limit: 25 };
    else if (path.endsWith(`/support/${id}`))
      data = {
        id,
        subject: 'Readable ticket',
        status: 'open',
        messages: {
          items: [{ id, body: 'Plain text message', authorKind: 'customer', createdAt: at }],
          total: 1,
          page: 1,
          limit: 25,
        },
      };
    else if (path.endsWith('/preview'))
      data = {
        announcement: row,
        recipientCount: 0,
        previewToken: 'preview-fixture',
        emailAvailable: true,
      };
    else if (path.endsWith('/announcements')) data = { items: [row], total: 1, page: 1, limit: 25 };
    else return route.fulfill({ status: 404, json: { message: 'Missing accessibility fixture' } });
    return route.fulfill({ json: data });
  });
  await page.goto(`/admin/support?ticket=${id}`);
  await expect(page.getByLabel('Message', { exact: true })).toBeVisible();
  for (const theme of ['light', 'dark']) {
    await page.evaluate(
      (value) => document.documentElement.setAttribute('data-theme', value),
      theme,
    );
    const values = await textContrast(page);
    expect(values.length).toBeGreaterThan(0);
    for (const value of values)
      expect(value.ratio, `${theme}: ${value.text}`).toBeGreaterThanOrEqual(4.5);
  }
  await page.goto('/admin/announcements');
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  const password = page.getByLabel('Founder password to confirm');
  await expect(password).toBeFocused();
  for (const theme of ['light', 'dark']) {
    await page.evaluate(
      (value) => document.documentElement.setAttribute('data-theme', value),
      theme,
    );
    for (const value of await textContrast(page))
      expect(value.ratio, `${theme}: ${value.text}`).toBeGreaterThanOrEqual(4.5);
  }
  await password.press('Shift+Tab');
  await expect(page.getByRole('button', { name: 'Close dialog' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(password).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Preview', exact: true })).toBeFocused();
});
