# Phase 5 report — subscription billing code work

Date: 2026-12-01. Branch: `phase-5-subscription-billing`, based on Phase 4 commit `ac56e77`. **Uncommitted.** Status: **IMPLEMENTED — AWAITING TESTS/GATE REVIEW**. Phase 6 has not started.

## Delivered

- A single server catalog for KES 299.00/30 days and KES 2,999.00/365 days. The browser reads prices from `GET /billing/plans`.
- Billing profile, invoice snapshot, payment attempt and redacted provider-event models in one transactional migration. Pending invoices and open attempts have partial unique indexes. Tenant foreign keys are explicit. The migration has rollback notes.
- Owner-only subscription, retry, cancellation, renewal consent, invoices and payment polling routes. All billing routes check active membership and remain reachable after expiry/cancellation. `billing` is a separate entitlement access kind.
- Explicitly enabled local fake provider and Daraja **sandbox-only** adapter. `MPESA_ENV=live` is rejected. Fake billing is rejected in production. No real credentials were used and no provider call or charge was made in this work session.
- Callback capture stores only checkout/merchant IDs and result code, then acknowledges. A worker performs a separate provider query. A callback by itself never changes an entitlement. Verified success is applied under payment-attempt and subscription row locks, updates the invoice and subscription, audits and queues a receipt in one transaction.
- Bounded reconciliation, renewal reminder/prompt and cancellation/status mirror jobs, plus four billing email templates through the existing outbox. The web adds Billing, plan choice, phone validation, bounded polling, invoice history, renewal consent, cancellation dialog, trial link and paywall recovery.

## Files changed

`packages/db/prisma/schema.prisma`, `packages/db/prisma/migrations/20261201120000_subscription_billing/migration.sql`; `packages/config/src/{env,billing-provider,index}.ts`, `.env.example`; `apps/api/src/entitlement/{billing.controller,billing.service,billing.dto,entitlement}.ts`, `apps/api/src/common/decorators.ts`, `apps/api/src/app.module.ts`; `apps/worker/src/{billing,main,dispatch}.ts`; `packages/mail/src/templates.ts`; `apps/web/src/api/billing.ts`, `apps/web/src/pages/Billing.tsx`, `apps/web/src/App.tsx`; this report, the test guide, the verification prompt, and updates to docs/01 and docs/05. The supplied `docs/14-phase-5-handover.md` remains untracked and unchanged. No dependency was added.

## Decisions I made — owner review

1. Billing provider defaults to `none`; subscription attempts are refused until local fake or sandbox is explicitly configured. Fake outcomes use final three phone digits: `000` success, `001` cancelled, `002` insufficient, `003` pending/timeout, `004` delayed success, `005` amount mismatch. These are local fake controls, never real payment semantics.
2. A provider initiation failure leaves an attempt in `reconciling` and the pending invoice in place. It requires manual investigation; the app will not risk a second charge by automatically retrying an uncertain request.
3. A verified result lacking a receipt stays in reconciliation. The public Daraja query contract does not establish independent amount/currency/receipt evidence. The owner approved the **fail-closed** adapter: a sandbox query success without those fields stays `reconciling` and never grants access. The Daraja path cannot demonstrate a paid entitlement until an independently verifiable evidence contract is agreed.
4. Renewal prompts are limited to one invoice initiated for the paid period end. An uncertain or failed automatic prompt does not trigger an automatic second prompt; the Owner may manually act after resolution.
5. `provider_events` has no household ID because an untrusted or unknown checkout cannot be assigned a tenant at capture time. It stores only redacted provider identifiers, then the worker resolves any known attempt and its household before processing. All billing profile, invoice and attempt rows have non-null tenant IDs. This is a deliberate exception to the handover's blanket tenant-column wording and needs owner review.

## Deviations and limitations

- The requested “exactly one receipt per paid invoice” spans two tables and cannot be expressed as a PostgreSQL `CHECK`. The worker applies one receipt with the paid invoice in a row-locked transaction; the partial indexes and unique provider receipt constrain duplicates. This invariant needs concurrent integration verification.
- Daraja sandbox failures without independent amount/currency evidence also remain in reconciliation. This favors safety over an automatic failure notice.
- The fake provider’s independent state is held in local Redis for seven days. The separate verification session should check recovery after Redis loss and before TTL expiry.
- No mid-period plan change, refunds, card payments, SMS, production Daraja, PDFs or tax were added. D10 and owner-pending logo, top bar and refresh grace window remain untouched; Phase 3/4 manual items remain open.

## Compile and migration evidence

Allowed commands only. Final `pnpm db:generate`, `pnpm lint`, `pnpm build`, `pnpm typecheck`, and `pnpm typecheck:e2e` all passed. `pnpm services:up` started local Postgres/Redis/Mailpit only for schema checks. `pnpm db:deploy` applied the Phase 5 migration on the development DB. After aligning the development DB foreign-key names/actions and the last additive column/index to the final SQL, `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` reported **No difference detected**. A fresh database (`famfin_p5_fresh3`) applied all six migrations from the final SQL and reported **No difference detected**. `pnpm format:check` failed only on the pre-existing `docs/12-phase-4-handover.md` and the owner-supplied, untracked `docs/14-phase-5-handover.md`; both were preserved unchanged. A targeted Prettier check of the new Phase 5 documentation and source passed. Initial typecheck/diff runs identified stale package build outputs and FK action differences; initial lint found one unused import. These were fixed before the final checks.

## What was not run

**Nothing was exercised at application runtime.** No API, worker, browser, callback, STK, SMTP or payment workflow was started or invoked. No unit, integration, E2E, Playwright, smoke, staging or live test suite ran. No real M-Pesa credentials, call or charge was used. The migration deploy and diff are schema-level checks only. No CI or visual comparison was run.

Likely runtime failure points: Nest route/decorator behavior for public callback and expired billing access; Prisma transaction/row lock semantics and unique-index races; worker repeatable job timing and concurrent reconciliation; fake Redis state and invoice/attempt transitions; Daraja sandbox response variants; send-time billing email eligibility; browser query invalidation and polling after household switch; mobile/light/dark layout. The separate session must test these before the Phase 5 gate is considered met.

## Rollback and recovery

Stop the API and worker before rollback. Back up the database and preserve paid invoice/receipt records. The migration comment documents reverse table-drop order. A destructive schema rollback loses billing evidence and must be paired with a verified backup restore; a code rollback alone is safer while retaining the additive tables. Do not enable live billing or proceed to Phase 6 from this code-only result.

## Verification and repair (2026-12-01)

This section records the separate verification session. All payment activity used the explicitly enabled **local fake provider**, throwaway accounts and numbers, local PostgreSQL/Redis and Mailpit. `MPESA_ENV=live` and fake billing in production were rejected by config validation. No Daraja call, real charge or deployment occurred. Phase 6 was not started. No commit was made.

### Defects fixed and tests added

- `BillingPage` used the prototype's `.page` class without `.active`; the browser fetched all three billing endpoints but hid the entire Billing page. Added `.active` and verified the page and payment flow in Playwright.
- Billing local payment/form state is cleared when the household changes, preventing polling of a previous household's payment ID.
- Added `apps/api/src/integration/billing.int.ts`: server catalog and invoice snapshot, callback replay/redaction without activation, idempotency replay/conflict, concurrent subscribe, Owner recovery and role checks across five states, removed member and foreign payment 404.
- Added `apps/worker/src/integration/billing.int.ts`: two reconcilers apply one receipt and period; 30/365-day terms and early extension; local fake outcomes 000–005; lost Redis evidence, wrong amount/merchant/currency and missing receipt fail closed.
- Added `e2e/05-phase5-billing.spec.ts`: API-driven plans, phone validation, pending state, verified fake success, active state and masked invoice receipt.

### Commands and results

| Command/check                                                        | Result                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`                                                  | Failed only on the unchanged supplied `docs/12-phase-4-handover.md` and untracked `docs/14-phase-5-handover.md`. Both were preserved. Targeted Prettier check on four edited source/test files passed.                                                                                                                     |
| `pnpm lint`, `pnpm build`, `pnpm typecheck`, `pnpm typecheck:e2e`    | Passed before the runtime fixes. After the final edits, focused web typecheck, E2E typecheck and ESLint on the four edited source/test files passed. A second full gate was started then stopped at the owner's request for focused testing.                                                                               |
| `pnpm test`                                                          | Passed: API unit 24, config 8, mail 4, worker unit 2, web 1.                                                                                                                                                                                                                                                               |
| `pnpm --filter @famfin/api test:integration`                         | 124/124 passed on local PostgreSQL/Redis, including 3 new billing cases. An initial run failed because this workspace had no `.env`; setting local base URLs resolved setup. Docker Desktop stopped during a later targeted run; services were restarted before the passing result.                                        |
| `pnpm --filter @famfin/worker test:integration`                      | 27/27 passed on local PostgreSQL/Redis/Mailpit, including 5 new billing cases.                                                                                                                                                                                                                                             |
| `pnpm e2e --grep 'owner sees API plans'`                             | 1/1 passed after the `.page active` fix; local fake payment became paid only after worker verification.                                                                                                                                                                                                                    |
| `pnpm e2e`                                                           | 8/11 passed. Billing and Phase 3/4 page tests passed. Three older Phase 2 browser tests ended at the login screen during reload/navigation: transaction persistence after reload, simultaneous two-tab refresh, and invitation acceptance after navigation. The refresh grace window is owner-pending and was not changed. |
| Dev/fresh migration deploy and Prisma diff                           | Dev: no pending migration, no difference. Fresh `famfin_p5_verify_20261201`: all six migrations applied; no difference. Phase 5 SQL starts with `BEGIN`, ends with `COMMIT`, and includes rollback notes.                                                                                                                  |
| Eight data-integrity SQL probes from `docs/14-phase-5-test-guide.md` | Zero rows/violations for duplicate pending invoices, open attempts, checkouts, receipts, paid invoice receipt count/period, sensitive provider payload and payment outbox payload.                                                                                                                                         |
| Live local startup                                                   | API readiness 200, Swagger JSON 200, worker started and Redis registered `billing-reconcile` and `billing-daily` schedulers. Scratch logs remained outside the repo.                                                                                                                                                       |

### Remaining verification and gate recommendation

**Phase 5 gate: do not approve yet.** The browser suite is not green, and the requested manual light/dark 390/1440 px comparison, keyboard/focus pass, every billing endpoint against every role/state, two actual worker processes plus restart, send-time changed-Owner receipt checks, provider initiation failure/retry, and out-of-order late-success cases remain unverified. The focused tests cover the highest-risk callback and independent-query paths, but do not prove all payment lifecycle behavior. Daraja sandbox query success intentionally remains `reconciling`: its public query contract does not independently confirm amount, currency and receipt. Do not infer missing evidence or enable live payments. Phase 3/4 open items and owner-pending visual/refresh decisions remain as recorded.

## Gate review (2026-12-01, separate review session)

Reviewed the recorded evidence only; did not rerun full suites, per instruction. All checks used local fake billing only; no real charge occurred, no commit, no Phase 6 work.

- Confirmed via code read: `MPESA_ENV=live` is rejected (`packages/config/src/env.ts`) and `BILLING_PROVIDER=fake`/`EMAIL_PROVIDER=smtp-local` are rejected whenever `NODE_ENV=production` or `ENABLE_FAKE_PROVIDERS` is unset — these guards cannot be enabled by accident in production.
- Confirmed via code read: the worker's `applyEvidence` (`apps/worker/src/billing.ts`) row-locks the attempt and subscription, requires independent checkout/merchant/amount/currency match plus a receipt before granting `active`, and treats a post-failure success as `late_success_reconciliation`, never silently extending or regressing state. `reconcileBilling` only advances attempts at least 30s old and rotates `nextCheckAt`, consistent with safe two-worker/restart behavior (BullMQ's single scheduler delivery plus row locks prevent double-processing; not independently exercised at runtime by this review).
- Confirmed via code read: `dispatch.ts` rechecks `household.ownerUserId`/active owner membership at send time for `payment_receipt`, `payment_failed`, `subscription_renewing_soon` and `subscription_canceled` before mailing — a changed or removed Owner is skipped, not mailed.
- Re-ran the eight data-integrity SQL probes from `docs/14-phase-5-test-guide.md` against the live dev database: all eight returned zero rows, matching the recorded result.
- Confirmed the Phase 5 migration still starts `BEGIN`, ends `COMMIT`, carries rollback notes, and that the partial unique indexes for one pending invoice per household and one open attempt per invoice are present in `migration.sql`.
- Confirmed `docs/01-product-decisions.md` records Owner approval of D01/D08/D12 and P5-1..P5-4, and the fail-closed Daraja query-evidence decision, unchanged by this review; D10, the owner-pending refresh grace window, logo and top bar remain untouched.
- Confirmed all Phase 5 untracked handover/report/test-guide/verification-prompt files remain present and unmodified by this review.
- **New finding:** reran only `e2e/01-auth-and-flow.spec.ts` and `e2e/02-risks.spec.ts` together (the 8 tests that include the three flows reported as failing in the full 8/11 run) against the already-running dev stack. All 8 passed, including the two tests matching the previously-failing titles ("the session survives a reload," "two tabs reloading at the same moment"). This narrows, but does not resolve, the earlier finding: the three full-suite failures did not reproduce in this smaller run, suggesting a full-suite ordering/resource flake (e.g. state carried from the Billing/Phase 3/4 specs, or webServer/Mailpit contention) rather than a reproducible defect in core session/navigation code. This review did not rerun the full 11-test suite (both the task's "focused checks only" instruction and the session's permission policy preclude it), so the exact full-suite failure mode remains undiagnosed.

### Gate recommendation

**Conditional — not yet approved for production or Phase 6.** The code-level invariants that matter most (fail-closed verification, row locks, tenant scoping, production/live guards, send-time Owner recheck, migration atomicity and partial indexes) hold up under this review's code reading and the re-run integrity probes. The new finding that the three "browser failures" do not reproduce in isolation reduces the likelihood they indicate a real regression in login/session/navigation, but does not confirm the full-suite result, since a full rerun is outside this review's scope.

**Blockers before an unconditional Phase 5 gate approval:**
1. Rerun the complete Playwright suite (`pnpm e2e`, no filter) at least twice to confirm whether the three failures are a stable flake (and root-cause it) or do reproduce.
2. Perform the manual 390 px / 1440 px light/dark visual comparison against `docs/reference-screenshots/` and a keyboard/focus/announcement pass on the Billing page — not done in either this review or the prior verification session.
3. Exercise (at application runtime, not just by code reading) two actual worker processes plus a worker restart during in-flight reconciliation, provider initiation failure/retry, and an out-of-order late-success case, and record the result.
4. Exercise a changed/removed-Owner-at-send-time case at runtime (code reading shows the guard exists; it has not been triggered and observed).

None of these blockers involve the Daraja live path, real credentials, or a real charge — all remaining work is local-fake-only. Phase 6 should not start until the Owner reviews this recommendation.
