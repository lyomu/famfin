# Phase 4 verification guide

**Use in the separate verification session.** Implementation exists on `phase-4-notifications-settings`; no Phase 4 tests were written in the implementation session. The gate is open. Use only disposable local accounts and Mailpit. D12 is unapproved: no live sender, recipient, payment or deployment.

## 1. Run locally

Node >=22.12, pnpm 9 and Docker are required. From the repo root in PowerShell:

```powershell
pnpm install --frozen-lockfile
pnpm services:up
$env:NODE_ENV='development'
$env:DATABASE_URL='postgresql://famfin:famfin_dev_only@127.0.0.1:5433/famfin'
$env:REDIS_URL='redis://127.0.0.1:6379'
$env:APP_BASE_URL='http://localhost:5173'
$env:API_BASE_URL='http://localhost:3000'
$env:CORS_ORIGINS='http://localhost:5173'
$env:JWT_ACCESS_SECRET='dev-only-jwt-access-secret-replace-me-0001'
$env:REFRESH_TOKEN_PEPPER='dev-only-refresh-token-pepper-replace-me-0002'
$env:OTP_HMAC_SECRET='dev-only-otp-hmac-secret-replace-me-000003'
$env:EMAIL_PROVIDER='smtp-local'
$env:ENABLE_FAKE_PROVIDERS='true'
$env:SMTP_HOST='127.0.0.1'
$env:SMTP_PORT='1025'
$env:EMAIL_FROM_ADDRESS='notifications@famfin.app'
$env:SWAGGER_ENABLED='true'
pnpm db:generate
pnpm db:deploy
pnpm build
```

Apply the same variables in separate API and worker terminals, then run `node apps/api/dist/main.js`, `node apps/worker/dist/main.js` and `pnpm dev:web`. Open the app at `http://localhost:5173`, Mailpit at `http://localhost:8025` and Swagger at `http://localhost:3000/api/docs`. `EMAIL_PROVIDER=none` keeps pending events untouched; only `smtp-local` with `ENABLE_FAKE_PROVIDERS=true` sends locally. The config rejects fake providers in production. The apps do not load `.env` automatically.

Checks (on a fresh disposable DB as well as an existing dev DB for migration drift):

```powershell
pnpm format:check
pnpm lint
pnpm typecheck
pnpm typecheck:e2e
pnpm build
pnpm test
pnpm --filter @famfin/api test:integration
pnpm --filter @famfin/worker test:integration
pnpm exec playwright test
pnpm --filter @famfin/db exec prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code
pnpm audit --audit-level high
```

The supplied `docs/12-phase-4-handover.md` currently fails Prettier and must not be reformatted by this phase. The three old API auth integration assertions also assume OTP-only outbox rows; update them as part of verification to select by type and assert the new intended events. Do not remove the required emails to satisfy old assertions. See the Phase 4 report for the browser E2E session failures to investigate.

## 2. Change inventory and rollback

The code areas are listed in `docs/12-phase-4-report.md`. The one migration adds `notification_preferences` (user PK/FK, true bill/budget/billing defaults, false product default, `CHECK (billing_emails)`, updated timestamp), `budget_alert_state` (composite household/budget FK, threshold CHECK 80/100, unique budget/month/threshold), and a composite budget key. Both new FKs restrict deletion. Budget deletion explicitly removes its alert state; notification logs and outbox history remain. The existing bills household/due-date index is reused. There are no new dependencies or environment variables. Rollback instructions are in the migration comment; preserve outbox/log history and take a backup before any rollback. Never reset a populated database just to repair migration drift.

New email templates: `welcome`, `trial_started`, `trial_ending_soon`, `trial_ended`, `bill_due_reminder`, `budget_threshold_alert`; `otp_code` and `member_invited` remain. Payment receipt/failed/renewal/cancellation are Phase 5. The three BullMQ jobs are `trial-daily` (06:00), `bill-daily` (06:05) and `budget-daily` (06:10), all Nairobi time. A direct post-transaction budget threshold evaluator complements the daily sweep. Every new email travels through `outbox_events` and `notification_log`.

## 3. Behaviour inventory

All routes are under `/api/v1`; requests require a valid session. Global DTO validation rejects unknown properties. `GET /notifications/preferences` returns `{billReminders:true,budgetAlerts:true,billingEmails:true,productUpdates:false}` when the caller has no row. `PATCH /notifications/preferences` accepts a partial set of booleans, upserts **only the caller's** row and returns the full object. `billingEmails:false` returns 422 `mandatory_notification`; bad types or unknown fields return 400 `validation_failed`; no session returns 401 `unauthenticated`. These routes require no active household and work when its subscription is expired or canceled. Field names only are audited. No marketing email is sent in this phase.

`PATCH /users/me` accepts `{ "fullName": "Jane Nalianya" }` after trimming, length 1-100, and returns `{id,email,fullName,emailVerifiedAt}`. Missing/invalid/unknown fields are 400; unauthenticated is 401. Only the caller's row changes; the audit stores only the field name. `PATCH /household` already existed: Owner/Administrator can submit `{ "name": "New household name" }`, length 1-100. Viewer/Contributor get 403; expired/past_due writes get 402; other tenants are inaccessible. The response is the existing household shape.

Signup enqueues `trial_started` for the new owner (not invitees); first successful signup verification enqueues `welcome`. The dispatcher defers trial-start delivery while the owner is unverified. Daily trial scan selects the **current** owner for the three-day and ended notices. Bill scan selects unpaid, non-archived bills due today or in three Nairobi calendar days; only active verified Owner/Administrator recipients with `billReminders=true` receive a message. Budget crossing at 80 and 100% uses exact PostgreSQL/Prisma decimal sums of non-deleted expense transactions in that category/month; both thresholds can enqueue in one write. Only active verified Owner/Administrator recipients with `budgetAlerts=true` receive it. Dedupe keys are unique in the DB, and alert state allows each threshold once per budget/month. Delivery rechecks membership, role, preference, verification and source state. A skipped event gets a terminal skipped log with a reason; provider errors retry at 1 minute, 10 minutes and then terminal `failed` on the third attempt. `EMAIL_PROVIDER=none` does not dispatch.

Sample plain-text bill email (local fake data):

```text
Subject: FamFin bill reminder

Your household bill "Electricity" is due 2026-12-04. Recorded payments in FamFin do not send money.
```

Settings has one `h1` and Profile, Notifications, Household and Session sections. Profile edits name and shows email read-only. Optional bill/budget/product toggles update through the API; billing/security is always on and has no toggle. Owner/Admin may rename when entitlement permits writes; others see the name read-only. Sign out ends this device's session. Loading, error/retry, inline validation, disabled pending and status announcements are present. Theme alone uses `localStorage`.

## 4. Requirement-to-test matrix

| Rule                    | Recommended test and exact assertion                                                                                                                                                                                                                        |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P4-1, personal scope    | API integration: two users see their own defaults; patch one, read the other unchanged; absent row has the same defaults as a created default row.                                                                                                          |
| Mandatory and marketing | API integration: `billingEmails:false` is 422 and DB CHECK blocks raw SQL false; product default false; OTP, invitations and welcome still send with optional preferences off; no product-update event.                                                     |
| P4-2, recipients        | Real DB + fake clock: only active verified Owner/Admin with preference on get bill/budget events; Contributor/Viewer, removed and unverified users get none.                                                                                                |
| Send-time eligibility   | Enqueue, then remove member/change role/turn preference off; dispatch must return skipped, create terminal log, and send no Mailpit email. Move owner before trial dispatch; only current owner can receive.                                                |
| P4-3, bills             | At 20:59 and 21:00 UTC, assert Nairobi date changes; exactly one event three days before and one on due date; no overdue nag; paid/archived/date-changed bill skips. Reverse payment before due scan and assert eligibility returns.                        |
| P4-4, budgets           | Decimal fixture crosses 80 then 100, including both in one write; one event per threshold/recipient. Delete/edit below threshold and re-cross: no duplicate for same budget/month. Sweep catches a missed crossing. Linked bill/debt expense paths enqueue. |
| Dedupe/restarts         | Run each sweep twice, restart worker, then run two workers; count distinct dedupe keys and Mailpit sends as one per logical event.                                                                                                                          |
| P4-5, retries           | Fake provider fails three times: pending at +1m, +10m, terminal failed after third; terminal log exists and secret wiped. Failure does not change API mutation response. `EMAIL_PROVIDER=none` leaves rows pending.                                         |
| P4-6, templates         | Snapshot/render checks for six new plain-text subjects/body; no billing templates. Search payload, logs and job logs for code/token/secret/amount or full recipient address.                                                                                |
| P4-7, settings          | Playwright as Owner/Admin/Contributor/Viewer and expired account: edit/readonly, toggles, sign-out, validation, loading/retry, pending disabled, aria-live announcement, keyboard.                                                                          |
| Tenant integrity        | API integration and SQL: no cross-household budget state, event source or delivery; user in two households receives eligible notices for each separately.                                                                                                   |

## 5. Edge cases to run

Remove a member after enqueue but before send. Pay/archive a bill after enqueue; reverse payment before the due-day scan. Cross 80 and 100 in one transaction, then lower spend and re-cross. Change the household owner during trial; verify old owner is skipped and current owner gets only the applicable notice. Put one user in two households with different roles and preferences. Use an unverified email, `EMAIL_PROVIDER=none`, and a worker clock at both sides of Nairobi midnight. Run with an empty household and a budget with zero allocation. Simulate clock skew between enqueue and dispatch; delivery must not send a stale bill window or an already-ended trial notice. Check concurrency with two workers and a provider outage, including terminal failure and recovery after restart.

## 6. Data-integrity probes

Run on disposable local data. All queries should return zero rows unless stated otherwise:

```sql
SELECT dedupe_key, count(*) FROM outbox_events WHERE dedupe_key IS NOT NULL GROUP BY dedupe_key HAVING count(*) > 1;
SELECT * FROM notification_preferences WHERE billing_emails = false;
SELECT id FROM outbox_events e WHERE status IN ('sent','failed','expired') AND NOT EXISTS (SELECT 1 FROM notification_log l WHERE l.outbox_event_id=e.id AND l.status IN ('sent','failed','skipped'));
SELECT id FROM outbox_events WHERE status='pending' AND expires_at <= now(); -- Investigate promptly; expired secrets must be wiped by the worker.
SELECT id FROM outbox_events WHERE status IN ('sent','failed','expired') AND secret_payload IS NOT NULL;
SELECT budget_id,period_month,threshold,count(*) FROM budget_alert_state GROUP BY 1,2,3 HAVING count(*)>1;
SELECT s.id FROM budget_alert_state s JOIN budgets b ON b.id=s.budget_id WHERE b.household_id<>s.household_id;
```

Review `notification_log` by template/status (queued, sent, failed, skipped) and inspect `error` values for reason codes only. Inspect JSON payloads and worker logs with synthetic markers, not real secrets. Remember legacy OTP/invitation outbox payloads from Phase 1 still include a destination address; new Phase 4 events are ID-only.

## 7. UI review

Use keyboard only: tab through every control; ensure each checkbox, save button and sign-out is labelled, focus is visible, and validation or API errors are announced. Exercise loading, empty/default, API failure/retry, invalid name, pending save, success and read-only states. Compare light and dark at 390 px and 1440 px with `docs/reference-screenshots/settings-*-mobile.png` and `settings-*-desktop.png`. Record intentional differences: real Profile/Notifications/Household/Session sections replace the prototype's demo backup/reset/local-data actions; the current app shell's owner-pending logo/top bar differences remain. No native alert/confirm is used. Check that only `famfin_theme` appears in browser local storage.

## 8. Implementation-session evidence and next tests

The implementation session passed lint, typecheck, build, E2E typecheck, unit tests, worker integration (9/9), local migration deploy/diff on populated and fresh databases, and high-severity dependency audit. Local fake-clock sweeps queued trial/bill/budget events; one of each reached Mailpit. API integration was 112/115 because old auth tests assume OTP-only outbox; the owner-supplied handover alone fails format check. Browser E2E had two session-related failures after seven passes; a later fresh-DB run was interrupted after two similar failures and four passes. No Phase 4 automated test, CI, load run, full keyboard/visual comparison, two-worker concurrency check, or staging sender test was completed. Owner-review decisions and other risks are in the report.

Write tests in this order: (1) preferences isolation/mandatory constraints; (2) send-time removal/preference/role checks; (3) bill Nairobi windows and paid-after-enqueue; (4) exact budget crossing and dedupe, including linked expenses; (5) two-worker/restart concurrency; (6) retry/none provider/log lifecycle; (7) Settings Playwright states and visual review. Revise the three existing auth assertions to select OTP events by type. Resolve the session E2E failure without changing the owner-pending Phase 2 refresh contract under this gate.
