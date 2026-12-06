# Phase 4 handover — notifications, schedulers and settings

**Scope of this handover: implementation only. Do not write tests.** The owner will come back after implementing and a separate session will verify and write tests (same arrangement as Phases 2 and 3). Your last deliverable is a **test guide** (section 11) the owner brings to that session.

Read first, in this order: `AGENTS.md`, `docs/01` (decisions + approval record), `docs/02`, `docs/03`, `docs/04`, `docs/05` (Phase 4 row and the Phase 3 row), `docs/00-original-specification.md` sections 7 (notification tables), 9 (email system) and 13 (scheduler), `docs/11-phase-3-handover.md` and `docs/11-phase-3-report.md` (conventions this phase continues), and the **"Verification" notes in the Phase 3 row of `docs/05`** (defects the last phase shipped with). The prototype is `prototype/famfin_kenya_budget_tracker_improved_ui_v2.html`; screenshots are in `docs/reference-screenshots/`.

## 0. Gate: record these before coding

State of the gate: Phase 3 is **verified with conditions** and committed (`8098331` on `phase-3-goals-debts-bills`). Its open items (manual visual/accessibility review, UI action flows for debts/bills/household/reports, CI) are **not yours to close**. The owner-pending Phase 2 items (logo glyph, top bar, refresh grace window) are **not yours to change**. D12 (provider) is **not approved**: use only the local fake provider (Mailpit). **No live provider call, no real email to a real address.**

Branch from the committed Phase 3 (create `phase-4-notifications-settings`; do not touch `phase-3-*`). Never reformat the supplied docs.

The items below are _new policy choices this handover proposes_. If they are not recorded as approved in `docs/01` → "Approval record", **stop and ask the owner**. Recommended answer: approve all as proposed.

| ID   | Choice                        | Proposed baseline                                                                                                                                                                                                                                                                                                                                                                                             |
| ---- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P4-1 | Preference model              | Per **user** (not per household): `bill_reminders`, `budget_alerts`, `product_updates` (default **false**, opt-in per `docs/01`). `billing_emails` is stored but **cannot be turned off** (always true; PATCH of false is `422 mandatory_notification`). OTP, security and invitation notices are never gated.                                                                                                |
| P4-2 | Who receives household alerts | Bill reminders and budget alerts go to **Owner and Administrator** members who are active, verified, and have the preference on. Contributors/Viewers receive none in this phase. Removed/pending members never receive anything.                                                                                                                                                                             |
| P4-3 | Bill reminder timing          | One reminder when an unpaid, non-archived bill is **3 days before** its due date and one **on** the due date (Nairobi calendar date from the injected clock). No overdue-nagging, no recurrence. A paid/archived/reversed-then-unpaid bill is evaluated on the day it is processed.                                                                                                                           |
| P4-4 | Budget alerts                 | One email when a category's spend for a month first crosses **80%** and one at **100%** of its allocation, per budget per month per threshold. Evaluated after a transaction is created/edited/deleted (enqueue only; never inline sending) **and** by the daily sweep as a safety net. No repeat unless a threshold is crossed again after dropping below it and the owner has not been told for that month. |
| P4-5 | Delivery policy               | Retry 3 times with backoff 1 min, 10 min, 1 h (spec 9.1); then `failed`, never silently dropped. A failed send never fails or delays an API request. No email contains an amount for a member who lacks permission to see it (recipients are Owner/Admin only, so figures are allowed; **no OTP/token/secret ever in `payload`**).                                                                            |
| P4-6 | Scope of templates this phase | Build `welcome`, `trial_started`, `trial_ending_soon`, `trial_ended`, `bill_due_reminder`, `budget_threshold_alert` (plus the existing `otp_code`, `member_invited`). **Billing templates (`payment_receipt`, `payment_failed`, `subscription_renewing_soon`, `subscription_canceled`) are Phase 5**: do not add them or any M-Pesa/subscription change.                                                      |
| P4-7 | Settings scope                | Personal: profile name, notification preferences, sign-out of this device. Household (Owner/Admin): household name. **Not** in this phase: email/phone change, password change UI beyond what Phase 1 shipped, billing tab content, data export/deletion requests (D10), theme remains `localStorage`.                                                                                                        |

Record approvals (date + wording) in `docs/01`. Anything else you decide goes in the Phase 4 report under "Decisions I made", marked for owner review.

## 1. What Phase 4 delivers

Backend: preference storage and API; a notification service that decides **who** and **whether** (preferences, role, membership status, dedupe) and writes to the existing outbox; the six templates in `packages/mail`; worker scheduler jobs (hourly/daily, BullMQ repeatables) for trial reminders, bill reminders and the budget sweep; retry/backoff and failure handling; `notification_log` completeness (queued/sent/failed/skipped); household rename.
Web: a real **Settings** page (personal profile + notification preferences; household section for Owner/Admin) replacing the current placeholder.

**Out of scope**: M-Pesa, subscriptions, payment/renewal emails, SMS, push, per-category or per-bill custom reminder rules, digest emails, marketing sending (the preference exists; nothing sends product updates), email/phone change, D10 export/deletion, any live provider or domain/DKIM work.

## 2. Repo orientation (reuse what exists)

- Monorepo: `apps/api` (NestJS ESM), `apps/web` (Vite + React 19), `apps/worker` (BullMQ; `main.ts`, `dispatch.ts`, `system-queue.ts`), `packages/db`, `packages/config`, `packages/contracts`, `packages/mail` (`templates.ts`, `provider.ts`, `seal.ts`).
- **Existing outbox** (`OutboxEvent`, `NotificationLog`, `OutboxService`): `type` like `email.otp_code`, non-secret `payload`, optional sealed `secretPayload`, `dedupeKey` unique, `availableAt`, `expiresAt`, `attempts`. Extend it, do not build a second queue. Confirm what the dispatcher already does about retries, `skipped`, and `expiresAt`, and fill gaps rather than duplicating.
- `TemplateName` currently is `'otp_code' | 'member_invited'`. Templates are plain-text renderers with typed variables; follow that style (plain text only; no HTML unless the owner approves).
- **API conventions still apply** (Phase 3 handover section 2): ESM `.js` specifiers, explicit `@Inject`, `@HouseholdScoped` + `@Roles` on every tenant route, `HouseholdsService.ctx(req)`, `ApiError`, other tenants are 404, inject `CLOCK` (never `new Date()`), audit ids/counts only, Swagger response DTOs, one idempotency helper. Preferences are **user-scoped, not household-scoped**: use the authenticated user from the guard, never a user id from the client, and `GET/PATCH /notifications/preferences` must only ever touch the caller's own row (spec: "own preferences only").
- **Schema workflow and lessons** (Phase 3 handover section 2 plus verification): explicit referential actions in hand-written SQL; `@updatedAt` where SQL sets a default; **wrap the migration in `BEGIN; ... COMMIT;`** (a non-atomic migration left a stuck P3009 state last phase); `prisma migrate diff --exit-code` must print "No difference detected" on **both** the dev DB and a fresh DB; check that existing rows satisfy any new CHECK before adding it. Do not rely on the app ever having been "never populated" for a column.
- **Scheduling:** BullMQ repeatable jobs in the worker with deterministic job ids (no duplicates after restart or with two workers). Every job takes `now` from an injectable clock (the worker has no `CLOCK` yet; add the same pattern) and processes in **bounded batches ordered by id** so it cannot load every household into memory. Handlers must be idempotent: running a job twice sends nothing twice (use `dedupeKey` such as `bill_due:{billId}:{dueDate}:{window}:{userId}`).
- **Tenant safety in jobs:** a job handler is server code with no request, so it must still scope every query by `household_id` and re-check **active membership, role and preference at send-time** (a member removed between enqueue and dispatch gets nothing; re-check in the dispatcher, not only when enqueuing).
- **Web conventions:** unchanged (memory-only token, `localStorage` theme only, money as strings, never `qc.clear()` on household switch, query keys include household id, strict TS). Reuse `components/ui.tsx` and prototype classes; keep the look.
- **Local run:** `pnpm services:up`, env from `docs/09-phase-2-test-guide.md` (worker needs the same variables and `ENABLE_FAKE_PROVIDERS=true`, `EMAIL_PROVIDER=smtp-local`), `pnpm build`, `pnpm db:deploy`. Mail is read at `http://localhost:8025`. Windows: stop leftover `node` processes by PID after checking their command line. Windows quirk from last phase: writing logs to a relative path can land outside the repo; use the scratchpad.

## 3. Data model (one migration)

- **`notification_preferences`**: `user_id` PK/FK (`ON DELETE CASCADE` is **not** allowed by the "no cascading loss" posture unless it is only preference data; state the choice), `bill_reminders boolean NOT NULL DEFAULT true`, `budget_alerts boolean NOT NULL DEFAULT true`, `billing_emails boolean NOT NULL DEFAULT true CHECK (billing_emails)`, `product_updates boolean NOT NULL DEFAULT false`, `updated_at`. Rows may be created lazily; a missing row means defaults. Backfill is not required, but reads must behave identically with or without a row.
- **`budget_alert_state`** (or equivalent): `household_id`, `budget_id`, `period_month`, `threshold` (80/100), `notified_at`, composite FK to `budgets (household_id, id)`, `UNIQUE (budget_id, threshold)` per month, so a threshold is announced at most once.
- Extend `notification_log`/`outbox_events` only if needed for: `recipient_user_id`, `household_id`, `skipped` reason code (`preference_off`, `not_member`, `unverified`, `provider_disabled`), `next_attempt_at`. Keep `payload` non-secret.
- Optional index for the bill sweep: `bills(household_id, due_date)` where `archived_at IS NULL` (confirm against existing indexes before adding).

## 4. API (all under `/api/v1`)

| Route                                  | Roles                            | Behaviour                                                                                                                |
| -------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `GET /notifications/preferences`       | any authenticated user (own row) | `{ billReminders, budgetAlerts, billingEmails, productUpdates }` with defaults when no row.                              |
| `PATCH /notifications/preferences`     | own row                          | Partial booleans; unknown fields 400; `billingEmails:false` is `422 mandatory_notification`. Audited (field names only). |
| `PATCH /household` (or existing route) | Owner/Admin, write               | Rename household (1-100 chars). Audited without the name. Confirm whether a route already exists before adding.          |
| `PATCH /users/me` (or existing route)  | self                             | Update `fullName`. Confirm what Phase 1 already provides; reuse it.                                                      |

Preferences must work even when the household subscription is `expired`/`canceled` (they are user-level, not finance data) and must not require an active household. Decide and document the access level.

## 5. Worker

1. **Dispatcher hardening:** retry with backoff 1 min / 10 min / 1 h, then `failed`; provider outage never crashes the worker; `provider = null` (`EMAIL_PROVIDER=none`) leaves events pending untouched; secrets stay sealed/wiped as in Phase 1; re-check recipient eligibility at send-time and mark `skipped` with a reason instead of sending.
2. **Trial reminders (daily):** `trial_ending_soon` 3 days before `trial_ends_at`, `trial_ended` once after expiry with no active subscription, to the Owner only. `welcome` after email verification and `trial_started` at signup completion are enqueued by the API in the same transaction as the event that triggers them (same dedupe rules).
3. **Bill reminders (daily, after 06:00 Nairobi):** per P4-3. **Budget sweep (daily)** plus the post-transaction enqueue per P4-4.
4. All jobs: deterministic ids, batch by id, injectable clock, dedupe keys, structured logs with **counts and ids only** (no emails, amounts or names).

## 6. Web: Settings page

Real tabs/sections as the prototype shows them (inspect the screenshot): **Profile** (name; email shown read-only), **Notifications** (the three optional toggles with honest text; billing/security shown as "always on" and not togglable), **Household** (name edit for Owner/Admin; read-only for others), sign out. All states: loading, error/retry, validation next to fields, disabled-while-pending, optimistic update only if rolled back on error, `aria-live` confirmation. One `h1`. No `window.confirm/alert`. Nothing but theme in `localStorage`.

## 7. Self-review checklist before you report

- Preferences endpoints cannot read or write another user's row; mandatory notices cannot be disabled; `product_updates` default is off and nothing sends it.
- Every email is enqueued (never sent in the request); a failed provider never fails the API call; retries follow P4-5 and end in `failed` with a log row.
- Eligibility (active member, Owner/Admin, verified, preference on) is checked **at send-time** as well as enqueue-time; removed members receive nothing.
- Dedupe holds across job re-runs, worker restarts and two concurrent workers; thresholds and reminders cannot double-send.
- Due-date and "3 days before" logic uses the Nairobi date from the injected clock (test mentally: 20:59 vs 21:00 UTC).
- No secret, OTP, token, amount-less-than-needed detail or full email address in `payload` logs, `notification_log`, or job logs.
- Migration is wrapped in a transaction, has rollback notes, and `migrate diff` is clean on dev and fresh DBs; existing data satisfies new constraints.
- No billing templates or M-Pesa code added; no new dependencies unless unavoidable (then justify).

## 8. Definition of done

Run and report exact results (do **not** add tests): `pnpm format:check`, `pnpm lint`, `pnpm build`, `pnpm typecheck`, `pnpm typecheck:e2e`, `pnpm test`, `pnpm --filter @famfin/api test:integration`, `pnpm --filter @famfin/worker test:integration`, `pnpm exec playwright test`, the two migration diffs, and `pnpm audit --audit-level high`. **All existing suites must still pass** (current: API integration 115, worker integration 9, unit 24+4+8+2+1, Playwright 9). Fix regressions you cause; do not edit an existing test to hide one. Also do a manual walkthrough: trigger each job against a fake clock and read the mail in Mailpit.

## 9. Stop conditions

Stop and ask the owner if: section 0 approvals are missing; a requirement conflicts with an approved decision; you need a new dependency; a Phase 1-3 defect needs a contract change; or you would have to touch owner-pending items. Do not start Phase 5. Do not commit unless asked. No live providers.

## 10. Deliverables

1. Code, migration with rollback notes, Swagger for new routes.
2. `docs/12-phase-4-report.md`: what you built, files changed, **decisions you made** (owner-review list), deviations, deferrals, risks, commands run with results, what was **not** run.
3. `docs/05-implementation-plan.md` Phase 4 row updated ("IMPLEMENTED, AWAITING TESTS/GATE REVIEW", no claim of tested).
4. `docs/12-phase-4-test-guide.md` (section 11).
5. A final chat message summarising 2-4 and linking the files.

Suggested order: approvals recorded; migration and `db:generate`; preference service + API; notification service (eligibility, dedupe) and templates; dispatcher hardening; jobs with fake clock; transaction-triggered budget enqueue; Settings page; manual walkthrough; docs.

## 11. The test guide you must produce (`docs/12-phase-4-test-guide.md`)

Self-contained and honest. Include: (1) exact run commands/env incl. worker and Mailpit; (2) what changed (files, tables, constraints, endpoints, jobs, templates, dependencies); (3) behaviour inventory per endpoint, job and page with roles, inputs, outputs, every error code and a sample email; (4) requirement-to-test matrix covering P4-1..P4-7, dedupe under re-run/restart/two workers, send-time eligibility, retry/backoff and terminal `failed`, provider outage, Nairobi date boundaries, preference isolation between users, mandatory notices, no secrets in payload/logs, household rename, Settings UI states; (5) edge cases (member removed between enqueue and send, bill paid/archived after enqueue, budget crossing 80 then 100 in one transaction, threshold dropping and re-crossing, trial ending while household changes owner, user in two households, unverified email, `EMAIL_PROVIDER=none`, clock skew, empty household); (6) data-integrity SQL (no duplicate dedupe keys, `notification_log` row per terminal event, no `billing_emails=false`, no pending events past expiry, no secret bytes after dispatch); (7) UI checklist (keyboard, labels, errors announced, light/dark, 390 px and 1440 px against `docs/reference-screenshots/`, intentional differences); (8) verification you performed, what you did not, known bugs and decisions needing review; (9) the first tests you recommend writing, in priority order.
