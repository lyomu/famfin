# Phase 2 implementation report

Date: 2026-11-30. Branch: `phase-2-transactions-budgets`. Status: **implemented and verified (minimal scope, see "Verification and repair" at the end); awaiting owner gate decision**. No commit was made.

> The sections up to "Verification and repair" are the original implementer's report, written before any check was run. Statements such as "nothing was verified" and "Not run" are historical; the final section is authoritative.

## Approval and scope

The owner approved D05, D07 and the seven prototype deviations as proposed on 2026-11-30. The approval record is in `docs/01-product-decisions.md`. Phase 2 only was attempted. Goals, debts, bills, full reports/exports, household management UI, billing flow and notifications remain for later phases. No sample financial records were added.

## Built

- Prisma models and migration: `categories`, `transactions`, `budgets`, `idempotency_keys`; composite tenant/category/type foreign keys, money/date CHECKs, soft-delete indexes, default-category backfill and rollback/recovery notes. Signup seeds the prototype's 15 expense and 8 income categories in the same transaction as the owner household.
- Finance API: category list/create/rename/archive; transaction list/search/filter/create/read/edit/soft-delete; budget list/create/read/edit/delete; dashboard summary. Server guards enforce membership, roles and entitlement. Money stays decimal strings, aggregates use PostgreSQL/Prisma decimal sums, and the injected clock supplies Nairobi dates. Mutation audits contain ids/type/category only.
- Web: memory-only access token, refresh cookie flow with same-tab and cross-tab refresh lock, auth screens, household picker/switcher, trial/expired messaging, dashboard, transactions, budgets, category management and later-release placeholders. Query cache clears on logout/switch. The prototype CSS and mobile icon rail remain in use. Export CSV is absent; dashboard future-phase cards are omitted. The chart uses server history, the legend matches its bars, and the dark `.ticon` selector is scoped.
- Added `react-router-dom` for real routes and invitation deep links. No other dependency was added. The lockfile was updated. Shared web types are handwritten; generated OpenAPI types and drift gate are owed.

## Files changed

`docs/01-product-decisions.md`, `docs/05-implementation-plan.md`, this report and test guide; `packages/db/prisma/schema.prisma`, `packages/db/prisma/migrations/20261130190000_core_finance/migration.sql`; `apps/api/src/app.module.ts`, `apps/api/src/auth/auth.service.ts`, `apps/api/src/finance/{defaults,dto,values,finance.service,finance.controller}.ts`; `apps/web/package.json`, `pnpm-lock.yaml`, `apps/web/src/App.tsx`, `apps/web/src/pages.tsx`, `apps/web/src/components/ui.tsx`, `apps/web/src/api/{client,auth,households,categories,transactions,budgets,reports,billing}.ts`, `apps/web/src/styles/prototype.css`.

## Decisions I made (owner review)

1. The optional copy-previous-month budget action was skipped. The owner can decide whether to add it in a follow-up.
2. Phase 3 dashboard cards are omitted, while later-release navigation remains visible with an honest placeholder.
3. Default category rows are ordinary user-managed categories, as proposed. No separate system flag was added.
4. Category listing uses the standard list envelope even though the handover's category bullet did not spell out pagination.
5. Shared web API types are handwritten; OpenAPI type generation is deferred.

## Known limitations and likely follow-up fixes

- **Nothing was verified after implementation.** Type errors, migration drift and browser defects are possible. Treat the code as unreviewed until the next session runs the guide.
- The category rename UI currently uses a browser prompt. Replace it with a labelled in-app form during the UI test pass.
- The refresh lock uses `navigator.locks` where available; browsers without it only serialize refresh within one tab. Test the target browsers and provide a cross-tab fallback if needed.
- The dashboard chart computes bar heights from BigInt cents, but visual fit and screen reader behavior need review against the reference screenshots.
- The idempotency key expiry is applied when that key is next used; there is no scheduled cleanup job. Unused expired rows persist until a later retention task.
- No response DTO classes were added for the finance response shapes; Swagger route descriptions and request DTOs exist, but response schemas should be expanded in the verification pass.
- Date range upper boundary `2100-12` and concurrent mutation races need focused tests.

## Commands run

Implementation commands only: `git switch -c phase-2-transactions-budgets`, `pnpm db:generate` (Prisma client generated), `pnpm --filter @famfin/web add react-router-dom` (dependency and lockfile updated). Read-only file inspections were also used.

**Not run at the owner's request:** format check, lint, typecheck, build, unit tests, API/worker integration suites, migration deploy/diff, API/worker/web runtime walkthrough, Playwright, visual review and CI. No result is claimed for them. The next phase is **Phase 2 testing and gate review**, then Phase 3 only after the owner accepts the gate.

---

## Verification and repair (2026-11-30)

Scope was deliberately kept **minimal at the owner's request** ("don't overdo it, minimal necessary tests"). Everything below was actually run on this machine (Windows 11, Node 24.12, Docker PostgreSQL 16 / Redis 7 / Mailpit, Microsoft Edge for E2E). Not run: see "Not verified".

### Commands and results

| Command | Result |
| --- | --- |
| `pnpm db:deploy` on the existing dev DB (with Phase 1 data) | applied; backfill ran on real households |
| `prisma migrate deploy` on an empty scratch DB, then `prisma migrate diff ... --exit-code` | applies (16 tables); **drift found, fixed** (below); afterwards "No difference detected" on both the dev and the fresh DB |
| `pnpm format:check` / `pnpm lint` | pass / pass (after fixes) |
| `pnpm build`, `pnpm typecheck` | pass (after fixing 7 web type errors) |
| `pnpm typecheck:e2e` | pass |
| `pnpm test` (unit) | pass: mail 4, config 8, web 1, worker 2, api 20 (9 existing + 11 new money/date tests) |
| `pnpm --filter @famfin/api test:integration` | **103/103** = 46 existing Phase 1 (unedited) + 57 new Phase 2 |
| `pnpm --filter @famfin/worker test:integration` | 9/9 on three reruns; **one transient failure** in the final regression run (see residual risks) |
| `pnpm exec playwright test` (real browser, real API/worker/Mailpit) | **8/8** |
| `pnpm audit --audit-level high` | no known vulnerabilities |

### Tests added

- `apps/api/src/integration/finance-categories.int.ts` (14): default 15+8 categories, invitee seeds nothing, migration backfill idempotent, normalisation/uniqueness, Unicode names, public shape, archive/restore/rename, roles, audit redaction; **DB constraints bypassing the API** (composite tenant/type FKs for transactions and budgets, CHECKs, unique budget month, the integrity SQL from the test guide).
- `finance-transactions.int.ts` (23): amount/date/field validation, category rules, idempotency (replay, changed body, per-user scope, **10 simultaneous POSTs = one row and one audit event**, 24 h expiry), literal search for `%`, `_`, `\`, quotes and Unicode, filters/order/pagination bounds, PATCH rules, the **D05 own-entry matrix**, linked-record guard, soft delete with redacted audit, tenant isolation, removed member with a live token, past_due/expired behaviour.
- `finance-budgets.int.ts` (20): decimal math (62.5 %, 150.6 %, zero allocation, negatives), month-boundary inclusivity, uniqueness including **simultaneous creates**, validation, 2000-2100 limits, roles, **Nairobi midnight (20:59:59 vs 21:00:00 UTC)**, leap day, summary fixture (100.00 / 26.30 / 73.70, then 74.90 after a soft delete), period/range rules, six-month window independent of the period, exact decimal sums, **concurrency** (20 parallel writes plus reads; archive-vs-create race; edit-vs-delete race), Swagger response schemas.
- `apps/api/src/finance/values.spec.ts` (11): money/date/Nairobi/`nextMonth` unit tests.
- `e2e/01-auth-and-flow.spec.ts` (5) and `e2e/02-risks.spec.ts` (3): signup via Mailpit OTP; empty dashboard with no fake data; no financial/secret data in storage and no JS-visible cookies; failed login not treated as an expired session; reload and logout; **transaction, budget and dashboard flow**; persistence across reload and a **second device** (new-device code); edit/delete with confirmation; two tabs reloading simultaneously; **household switch** (viewer read-only, no cross-household data); in-app category rename; editing a transaction in an archived category; server field errors. A fixture fails any test on uncaught browser errors.
- Harness additions only: `FakeClock.set()`, `finance-helpers.ts`, `e2e/helpers.ts`, `e2e/fixtures.ts`, `e2e/global-setup.ts`, `scripts/e2e-stack.mjs`, `playwright.config.ts` (new root dev-dependencies: `@playwright/test`, `pg`, `@types/pg`, `@types/node`).

### Defects found and fixed

**Data layer and API**

1. **Migration drift**: `schema.prisma` and the migration disagreed on foreign-key referential actions and `updated_at` defaults, so `migrate diff` (a CI step) failed. Fixed with schema `@default(now()) @updatedAt` and a new migration `20261130200000_align_finance_foreign_keys` (the applied migration was not rewritten).
2. **Unicode category names returned HTTP 500** (for example `İstanbul`): the JS-computed `name_key` violated the DB CHECK because JS and PostgreSQL lower-casing differ. The key is now computed by PostgreSQL.
3. **Category responses leaked raw rows** (`householdId`, `nameKey`): now a public shape.
4. **Whitespace-only description accepted**, **`PATCH amount: ""` silently ignored**, **`?q=` returned 400**: fixed (trim, explicit undefined checks, empty `q` means no search).
5. **Archive races**: category validity was checked outside the write transaction, so an archive could slip in between check and insert. Now a `FOR SHARE` row lock inside the transaction; edit and delete are conditional on "not deleted", so a concurrent delete wins cleanly.
6. **Swagger had request schemas only**: added response DTOs, typed success and error responses, and the required `Idempotency-Key` header (covered by a test).
7. Validation errors from the money/date helpers now carry `fieldErrors` with the right field name.
8. One lint error, 7 `noUncheckedIndexedAccess` type errors, and formatting of the implementer's files.

**Web**

9. **Switching households left the UI on the old household's name and role** (owner controls shown for a viewer household) because `qc.clear()` detached the observed `me` query. Found by E2E; fixed.
10. Unhandled `CancelledError` on logout (fire-and-forget fetch cancelled by `qc.clear()`), and a **failed login was treated like an expired session** (needless refresh and the sign-out handler): auth routes now bypass refresh and sign-out.
11. Category rename used `window.prompt()`: replaced by a labelled in-app form (Esc cancels, server errors shown, no dialog).
12. A transaction in an archived category could not be edited (the form re-sent the category): only changed fields are sent now and the archived category stays selectable.
13. Server field errors now appear beside the field (`aria-invalid`, `aria-describedby`); clearing the budget month input no longer sends an invalid month; modal initial focus goes to the first field; duplicate `h1` removed; the invitation link keeps its token; password-reset success is announced.

### Known risks from the original report: outcome

| Risk | Outcome |
| --- | --- |
| Migration drift | **Real, fixed** (item 1) |
| Category rename UI | **Real, fixed** (item 11) |
| Cross-tab refresh fallback | The Web Locks path works (E2E, 4 simultaneous reloads). A BroadcastChannel fallback was written and **failed its test** (a tab that loads later misses the other tab's claim), so it was removed. **Residual:** without Web Locks (very old browsers) a simultaneous refresh from two tabs looks like token reuse and signs the user out. A proper fix is a short server-side reuse grace window (a security trade-off, owner decision). |
| Swagger response schemas | **Real, fixed** (item 6) |
| Search escaping | **Verified correct**; no change needed |
| Idempotency expiry | Verified (key reusable after 24 h). **Residual:** expired rows are only purged when the same key is reused; no cleanup job |
| Date upper boundary 2100-12 | Verified (budget, last day of the month, 2101-01 rejected) |
| Budget/transaction concurrency | Verified; hardened (item 5) |

### Not verified (honest list)

- **Manual visual and accessibility review was not done**: no 390 px or dark-mode comparison against `docs/reference-screenshots/`, no keyboard-only walkthrough, no screen-reader check. Only one failure screenshot was viewed (layout, sidebar and cards looked consistent with the prototype). Modal focus-trap, Esc and return-focus are implemented but have no test.
- No E2E for loading/empty/error-retry states, the 402 "Trial ended" screen, contributor own-entry in the UI, forgot/reset password, or invitation signup through the UI. The API tests cover the rules, and the viewer path is covered in E2E.
- CI never ran; clean-clone install and Node 22 not tested; no load or performance test; no secret scanner.
- API types for the web are still handwritten (no OpenAPI generation or drift gate), as the handover allowed.

### Residual risks and owner decisions

1. **Unexplained transient failure** of the Phase 1 worker test `a ping job is processed by the worker through real Redis` (10 s timeout) once, right after the heavy API run; 3 of 3 reruns pass. Not edited; watch for flakiness in CI.
2. Visual changes made by the implementer that are **not in the approved deviation list**, for owner decision: logo glyph `F` instead of the prototype's `₭`; top bar shows the household name plus "FamFin" instead of the prototype's greeting and date; per-page `h1` titles.
3. Refresh without Web Locks (above); no idempotency-key cleanup job; the budget progress bar's `aria-valuenow` uses the integer part (62 for 62.5 %).
4. Phase 2 tables have `updated_at DEFAULT now()` while Phase 1 tables have none (a small convention inconsistency).

### Gate recommendation

**Pass with conditions.** The data layer, API rules, tenant isolation, money and date maths, concurrency and the core UI flows are verified against real PostgreSQL, Redis, Mailpit and a real browser, and thirteen defect items (including a 500, a data-leak shape and two user-visible UI bugs) were found and fixed. Before calling Phase 2 fully done, the owner should: (a) accept or revert the visual changes in residual risk 2; (b) choose between accepting the no-Web-Locks logout risk or approving a server-side grace window; (c) optionally request the short manual visual/accessibility pass that was skipped. Phase 3 has **not** been started and nothing is committed.

To run it again: `pnpm services:up`, `pnpm build`, `pnpm db:deploy`, then `pnpm exec playwright test`. It starts web, worker and API itself via `scripts/e2e-stack.mjs`, uses Edge by default, and `BROWSER_CHANNEL=chrome` changes the browser.
