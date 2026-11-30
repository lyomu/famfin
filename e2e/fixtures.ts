import { expect, test as base } from '@playwright/test';

/**
 * Every test fails on an uncaught browser exception or console error (network 4xx/5xx log lines are
 * expected in negative tests and ignored). This is what exposed the unhandled CancelledError on logout.
 */
export const test = base.extend<{ failOnBrowserErrors: void }>({
  failOnBrowserErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
      page.on('console', (m) => {
        if (m.type() === 'error' && !/Failed to load resource/.test(m.text()))
          errors.push(`console: ${m.text()}`);
      });
      await use();
      expect(errors, 'uncaught browser errors').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };
