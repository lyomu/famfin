# Phase 4 implementation report

**Status:** implemented on `phase-4-notifications-settings`, awaiting the separate verification session and owner gate review. No tests were added or edited. No commit, live provider, billing integration, or deployment was made.

## Delivered

- Recorded the owner's 2026-12-01 approval of P4-1 through P4-7 in `docs/01-product-decisions.md`.
- Added per-user notification preferences (default bill and budget on, product updates off, mandatory billing on) and a budget threshold state table in one atomic SQL migration. Both new foreign keys restrict deletion. Budget deletion explicitly removes its derived threshold state while keeping outbox and delivery history.
- Added `GET/PATCH /api/v1/notifications/preferences` and `PATCH /api/v1/users/me` for the authenticated caller only. Preferences require no active household and remain available after subscription expiry. Household rename was already implemented in Phase 1 and reused.
- Added plain-text welcome, trial, bill, and budget templates. Signup queues trial start in its transaction; first successful signup OTP verification queues welcome in the email-verification transaction. The existing outbox carries all events with dedupe keys and ID-only, non-secret payloads for the new templates. New events receive a `queued` notification log row; dispatch records a terminal row.
- Added bounded worker sweeps for trial endings, due bills and monthly budget thresholds. BullMQ scheduler IDs are fixed, with daily jobs at 06:00, 06:05 and 06:10 Nairobi. The same threshold evaluation runs in transaction creation, edit, deletion, bill payment/reversal and debt repayment/reversal transactions. The worker rechecks active membership, role, verification, preference, bill state and budget spending before sending. Existing provider retry and sealed-secret paths remain in use. Valid recent OTPs get a bounded share of each outbox poll.
- Replaced the Settings placeholder with profile, notifications, household and session sections using the prototype's classes. It handles loading, retry, inline validation, pending state, status announcements and role-aware household editing.

## Files changed

Schema/migration: `packages/db/prisma/schema.prisma`, `packages/db/prisma/migrations/20261201090000_notifications/migration.sql`.

API: `apps/api/src/notifications/`, `app.module.ts`, `auth/auth.service.ts`, `common/outbox.service.ts`, `users/users.controller.ts`, `finance/finance.service.ts`, `bills/bills.service.ts`, `debts/debts.service.ts`.

Worker/mail: `apps/worker/src/notifications.ts`, `dispatch.ts`, `main.ts`, `packages/mail/src/templates.ts`.

Web/docs: `apps/web/src/api/settings.ts`, `pages/Settings.tsx`, `App.tsx`, `docs/01-product-decisions.md`, `docs/05-implementation-plan.md`, this report and `docs/12-phase-4-test-guide.md`. The owner's untracked `docs/12-phase-4-handover.md` was left unchanged. No dependency or lockfile change.

## Decisions I made — owner review

1. `notification_preferences.user_id` uses `ON DELETE RESTRICT`, consistent with the no-cascading-loss posture. Account deletion must explicitly remove preferences when that flow is approved. Budget alert state is operational dedupe data and is removed explicitly in the existing budget-delete transaction.
2. New queued log rows use `[queued]` in `recipient_masked`; the actual masked address is written only when dispatch resolves the verified user's current email. New outbox payloads contain IDs, month and threshold, never an email address or amount.
3. A trial-start event is created at signup, but an unverified owner's trial-start email is deferred for one minute at a time until verification. This keeps the OTP deliverable first. The event remains pending rather than being marked skipped.
4. New trial and budget emails render current household data at send time. Bill reminders render the current bill name and skip if paid, archived, moved to a different date or outside their reminder day.
5. The daily budget sweep scans all stored budget months in keyset batches. This catches missed transaction-triggered alerts but could become expensive as history grows; query plans and throughput require staging review.
6. Settings uses separate cards for its new sections; the supplied prototype shows one Preferences card with demo-only backup/reset actions. Those actions were omitted per P4-7. The supplied top bar and logo were not changed.

## Verification performed

- `pnpm db:generate`: passed. `pnpm services:up`: passed. `pnpm db:deploy` without exported `DATABASE_URL`: failed with an empty connection URL; after exporting the documented local URL it passed on the populated dev database and on a fresh `famfin_phase4_check` database.
- `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code`: **No difference detected** on both databases.
- `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm typecheck:e2e`, `pnpm test`: passed in the implementation run (API unit 24, worker 2, mail 4, config 8, web 1). `pnpm --filter @famfin/worker test:integration`: 9/9 passed. `pnpm audit --audit-level high`: no known vulnerabilities.
- `pnpm --filter @famfin/api test:integration`: **112/115 passed**. Three old auth tests assume an owner has exactly one outbox event or that its first event is an OTP. Trial-start and welcome events make those assumptions obsolete. The tests were left unchanged as required by the implementation-only handover.
- `pnpm exec playwright test`: first run 7/9 after the trial-start deferral; the two failing paths lost the session on reload/new-device sign-in. A focused rerun in the shared dev DB found one OTP timed out behind a large old email backlog; a bounded recent-OTP poll share was added. A run against a freshly migrated database was interrupted after two session-related failures and four passes; it is **not** a passing E2E result. The owner-pending Phase 2 refresh grace-window work was not changed.
- `pnpm format:check`: fails only on the owner's supplied `docs/12-phase-4-handover.md`, which this handover explicitly forbids reformatting. All changed implementation files were formatted.
- Local fake-clock walkthrough against the fresh database: `sweepTrials`, `sweepBills`, `sweepBudgets` queued 7, 1 and 2 events respectively across the local fixtures. One trial-ending, one due-bill and one budget-threshold event dispatched as `sent`; Mailpit showed their three subjects. This was a manual smoke check, not a concurrency, retry or boundary test.

## Remaining verification and risks

- Separate Phase 4 tests are still required for preferences isolation and validation; active/removed/changed-owner recipients; bill paid/archived after enqueue; threshold 80/100, drop and re-cross; scheduler restart/two workers; Nairobi 20:59/21:00 UTC; retry terminal failure; `EMAIL_PROVIDER=none`; and Settings keyboard/visual states.
- Existing API auth integration assertions must be revised in the verification session to select OTP events by type and account for the new required emails. No existing test was changed here.
- Investigate the two session-related Playwright failures before the gate. The refresh grace-window issue is an owner-pending Phase 2 item; do not change that contract under this handover without the owner's direction.
- No CI, load test, staging sender/domain check, or manual 390 px/1440 px light/dark comparison was performed. D12 remains unapproved; Mailpit is the only provider used.

Next: use `docs/12-phase-4-test-guide.md` in the separate verification session. Do not start Phase 5 before the owner gate decision.
