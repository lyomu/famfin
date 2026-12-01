# Manual visual/accessibility review — Dashboard, Transactions, Budgets, Goals, Debts, Bills, Household, Reports

Date: 2026-12-01. Closes the manual-review gap noted in `docs/05-implementation-plan.md` and `docs/18-phase-6-report.md`: Billing and Settings had already received a 390/1440 light/dark + keyboard pass (Phase 5/6 closures); the other eight core pages had not.

## What was run

`e2e/07-visual-review.spec.ts` (new): signs up, adds one income and one expense transaction, then visits all eight pages and for each asserts exactly one `<h1>`, captures a full-page screenshot at 390px and 1440px in both light and dark themes (32 screenshots total, written to the OS temp dir), asserts `document.documentElement.scrollWidth` never exceeds the viewport width (no page-level horizontal scroll), and confirms a `Tab` press lands on a visible, focused element. Result: **1/1 passed**.

A follow-up one-off check (not kept in the suite) added a real bill via the UI and re-verified the Bills table specifically at 390px, since the _prototype's own_ reference screenshot (`docs/reference-screenshots/bills-light-mobile.png`) shows a visually truncated "Amount" column — this was compared against the real app to confirm it is not a page-level overflow regression.

## Findings

- **No page-level horizontal overflow on any of the 8 pages**, at either viewport, in either theme — the automated `scrollWidth` assertion passed for all 32 captures.
- **The CSS design system (colors, spacing, typography, card/table/pill components, light/dark variables) is faithfully preserved**, confirmed by side-by-side comparison of Dashboard, Reports, Household and Transactions screenshots against `docs/reference-screenshots/*`.
- **List tables (Transactions, Bills) scroll within their own `.tablewrap` container (`overflow: auto`), not the page.** The prototype's own mobile reference screenshot shows the Bills table's Amount column visually truncated at 390px — re-verified with a real bill in the actual app and confirmed the real app shows the same contained-scroll behavior, not a page-level regression. This is a pre-existing prototype characteristic, not a defect introduced by the rebuild.
- **Known, already-recorded deviations, not new findings:** the top bar (logo, "Good morning" greeting replaced by household switcher/trial banner/user menu) differs from the prototype by design, to support real multi-household switching, sign-out and billing status — these are the already-documented "owner-pending logo/top bar" items from `docs/06-repository-audit.md`'s approved deviations, carried forward and still owner-pending; this review did not change them.
- **Keyboard reach**: a `Tab` press from page load on every one of the 8 pages lands on a visible, focused element (not lost focus). This is a basic reach check, not a full keyboard-navigation audit of every interactive control on every page — tables, filters, and per-row actions were not individually tabbed through on all 8 pages in this pass.

## Not covered by this pass

- Pixel-level diffing against the reference screenshots (none was performed or is available as an automated tool in this repo; comparison was visual/manual by directly viewing a representative sample: Dashboard, Reports, Bills, Household and Transactions, across both themes).
- A full per-control keyboard/focus-order and ARIA-label audit of every page (only the Billing and Settings pages have had that deeper pass, per `docs/14-phase-5-report.md` and `docs/18-phase-6-report.md`).
- Contributor/Viewer/past_due UI states for these 8 pages (only the Owner/active state was exercised here).

These remain open items for a future, deeper accessibility pass, but the core visual-parity and no-overflow gap flagged at the end of Phase 6 verification is now closed.
