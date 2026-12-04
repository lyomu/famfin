# Founder console — approved scope and phase 1 handoff

Approved in the 2026-12-04 planning conversation. The user requested implementation of the plan. This is platform administration, separate from household Administrator membership. Existing production/release gates remain open.

## Decisions and gates

- Exactly one provisioned founder, `platform_owner`; dedicated `/admin/login`, password plus an email OTP for every new admin session. No public registration, default founder, customer impersonation or automatic privilege escalation.
- Operations access only. No household transactions, budgets, goals, debts, contributions, repayments or household financial exports are exposed to platform staff. Subscription invoice amounts are platform billing data and are permitted. User-submitted support content belongs to phase 2.
- Account suspension/reactivation, session revocation, household suspension/reactivation, operational metadata, billing investigation/reconciliation retry, delivery operations, health, redacted audit, privacy review and preservation holds are phase 1.
- No manual payment confirmation, price edits, trial extensions or complimentary access. All supported providers remain local fake/Daraja sandbox. Live subscription collections are unavailable, rather than represented by a fabricated zero.
- Privacy review never executes erasure/export. Approval remains pending. `complete_external` requires prior approval and a fulfillment reference; it is an operator attestation, not automatic proof of fulfillment.
- Phase 2: customer-private text-only support conversations (Open / Awaiting customer / Resolved, replies reopen), generic email reply alerts, and in-app plus opt-in email announcements. Announcements require preview/confirmation, schedule/expiry/dismissal, immutable email snapshots, deduplicated delivery, send-time consent checks and unsubscribe using product-update preferences. No attachments, tracking pixels, email-to-ticket ingestion or unrestricted broadcasts.
- Phase 3: broader end-to-end, accessibility and release review. Stop for owner review between phases; no automatic advance, deployment, live charge or production broadcast.

## Phase 1 implementation

- Admin routes bypass the customer Root component and use a separate QueryClient/API client. Existing tokens, theme tokens, shared tables/cards/dialogs, dashboard shell, icons and responsive navigation are reused. Active navigation has no accent line.
- `/api/v1/admin/auth/{login,verify,resend,refresh,logout,me,reauthenticate}` uses separate admin JWT audience, refresh cookie path, database session/token tables and request context. Household permissions are not granted to an admin token; customer tokens cannot authenticate admin APIs.
- Access tokens expire after 15 minutes. Sessions expire after 30 minutes idle or eight hours absolute. Refresh tokens rotate, all historical digests remain replay-detectable within the session, and replay revokes the session. Grants, active account status and verification are checked on every request. Password changes/resets revoke admin sessions and outstanding admin challenges.
- Founder credential attempts are limited to five per account per 15 minutes; existing IP and OTP limits also apply. Cookie mutations require the existing trusted-Origin/X-Requested-With protection. Correct-password cooldown returns an actionable error instead of a challenge with no delivered code.
- `/api/v1/admin/overview`, `/health`, paginated `/:resource`, `/:resource/:id`, `/:resource/:id/actions` and `POST /holds` expose explicit field allowlists. Resources: users, households, subscriptions, invoices, payments, emails, privacy, holds, audit. Pagination defaults to 25, maximum 100. UUID record lookup is supported. Subscription status filtering refers to stored state; the table also presents effective state, and overview counts use effective state.
- Detail sublists are bounded to the first 100 memberships/sessions/review/evidence/delivery records and show truncation counts. They are not complete exports.
- Every corrective action requires a reason and recent password reauthentication (five minutes). The UI asks for password confirmation for each action. Successful changes and audit entries commit together. Lists/detail reads and denied corrective actions are audited. Finance audit metadata and raw callback/outbox payloads are excluded.
- User suspension revokes customer/admin sessions; reactivation does not restore them. The founder cannot suspend or revoke their own access through the UI. Household suspension blocks regular finance routes but preserves personal settings, billing and owner JSON export; it does not cancel, refund, reopen a closed household or modify any financial record. Membership responses add `suspended` so the customer UI can show the restricted state.
- Reconciliation retry only makes a matching-provider, eligible existing payment attempt due for the established worker; no new charge or direct activation occurs. Eligible failed non-secret email deliveries can be retried only with an enabled provider. OTP/invitation/sent/expired/non-delivery failures cannot be replayed as email sends. Send-time eligibility remains enforced by the existing dispatcher.
- Hold creation shares transaction advisory lock `47203420` with bounded retention cleanup. Existence is checked after locking; a hold cannot successfully commit while its subject is concurrently deleted by that sweep. Hold actor attribution is recorded in the audit trail. The retention scheduler remains disabled unless separately configured/approved.
- Worker heartbeat is written every 15 seconds with a 60-second Redis TTL. Health shows healthy/stale/unknown and point-in-time backlog ages, rather than assuming a process is working.

## Schema, configuration and recovery

Migration: `20261204090000_platform_admin`, additive and transactional. Adds the `admin_login` OTP purpose, household suspension fields, singleton `platform_owner`, `admin_sessions`, `admin_refresh_tokens`, and `privacy_reviews`. Review history references existing requests/users. No financial rows or existing memberships are rewritten. SQL CHECKs enforce singleton identity, suspension reason, review decisions and external-completion evidence.

No new environment variables or dependencies. Existing JWT/refresh/OTP secrets, allowed origins, Redis prefix, database URL and email/billing provider configuration are reused. Admin JWT audience and token-digest labels are separate from customer authentication. The worker must be rebuilt/restarted with the API to render admin OTPs and publish heartbeat.

Build the existing packages, apply the migration to the intended environment, and run the API, worker and web as documented in `07-local-development.md`. Do not apply to shared/production databases without separate authorization.

To provision an existing active verified account, from repository root with the intended local environment:

```powershell
node --env-file=.env scripts/platform-owner.mjs grant founder@example.com "Initial founder provisioning"
```

Replace the example email explicitly; there is no default account. The CLI serializes grant changes, refuses replacement of an active different founder, revokes the selected account's admin sessions and writes an operator audit entry. Revocation also works for disabled accounts:

```powershell
node --env-file=.env scripts/platform-owner.mjs revoke founder@example.com "Access recovery"
```

Then sign in at `/admin/login` and complete the emailed code. Locally, codes are delivered to Mailpit when `EMAIL_PROVIDER=smtp-local` and `ENABLE_FAKE_PROVIDERS=true` are explicitly configured. Never log or store plaintext codes/passwords/tokens in the repo.

Rollback: revoke the founder grant and stop new admin sign-ins first; roll application services back together. Leave additive tables/columns and the PostgreSQL enum value in place for a forward fix. Do not drop hold/review/audit records or delete customer data to undo this feature. Coordinate retention workers before rolling back the shared hold lock. Restore procedures and live-release approval remain governed by the existing runbook.

## Validation and review state

Local runtime at handoff: web preview is `http://localhost:5173/`, admin entry is `/admin/login`, Mailpit is `http://localhost:8025/`, and the preview proxy targets the FamFin API on port **3002**. An unrelated WSL/Next.js application took loopback port 3001; it was left untouched. The temporary local launcher at `%TEMP%/famfin-local/start.ps1` was updated to use 3002 and the FamFin API/web/worker processes were refreshed. The ready probe returned success and the mounted admin route returned the expected unauthenticated 401. This launcher is outside Git; inspect/reuse the running services before starting another stack.

The user selected `hello@lyomu.com` for eventual founder access, but that account does not exist in the local DB and the user explicitly said to do signup/provisioning later. Leave the grant unassigned until the user resumes that step. Do not promote the demo account or manufacture verification.

Implementation is phase 1 only. Targeted backend/frontend verification and operating evidence are recorded in the phase tracker. Integration fixtures use a dedicated `famfin_admin_int_*` PostgreSQL database and unique Redis prefixes; the founder singleton is never replaced in the running demo database by tests.

The new `apps/api/src/operator-tests/platform-admin.int.ts` integration file deliberately refuses to run against a non-isolated database. Run `pnpm --filter @famfin/api test:admin` separately with a migrated disposable `famfin_admin_int_*` database; the ordinary API integration command continues to run the existing suite without this operator-specific fixture. The founder login selection remains a user decision; no real/demo account is automatically promoted.

The browser test `09-platform-admin-ui.spec.ts` uses explicit API fixtures for frontend routing, form/action states and light/dark responsive captures. This is not a substitute for a complete real-server founder browser journey. Backend authorization and state changes are tested separately on real PostgreSQL/Redis. Full production/monitoring/legal/provider work remains outside this local phase.
