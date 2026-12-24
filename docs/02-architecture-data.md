# Architecture and database implementation supplement

## Repository and runtime
Proposed pnpm workspace (adapt to existing repo after inspection): `apps/web` React/Vite/TS, `apps/api` NestJS/TS, `apps/worker` NestJS/BullMQ, `packages/contracts` generated API types, `packages/ui` only if useful, `infra/`, `docs/`, `prompts/`. PostgreSQL via Prisma migrations; Redis for rate limits, jobs and short-lived coordination. API and worker separate processes, same domain modules via explicit shared libraries. Avoid business logic duplication. Same-origin `/api` reverse proxy preferred for secure refresh cookies; if cross-origin, explicitly configure credentials, CORS, cookie/CSRF policy and test browser behavior. Public HTTPS callback route separated from authenticated application routes. Dev Compose: PostgreSQL, Redis, local mail catcher, API, worker; web via dev server or container. No public DB/Redis ports in production.

Nest modules: auth, users, households, transactions, categories, budgets, goals, debts, bills, reports, billing, notifications, audit, health. DTO validation with class-validator (or one consistent validated approach), whitelist and reject unknown fields. OpenAPI generated from controllers; web types generated/checked in CI. TanStack Query keys include household and filters; invalidate linked summaries and clear on logout or household switch. Design tokens and reusable cards, tables, modal, toast, progress, pill and form field from original prototype. React Hook Form/Zod proposed for web forms. Keep theme in localStorage only.

## Schema requirements
Original Section 7 remains the baseline; add tables/columns below to resolve implementation gaps. UUID PKs, NOT NULL where required, foreign keys, timestamptz audit timestamps, date-only local calendar fields. `numeric(14,2)` money in database, decimal strings across APIs, decimal arithmetic in application. Integer shilling provider amount validated against invoice; no client-submitted price. Use CHECK constraints in reviewed SQL migration when ORM cannot express them.

| Table | Minimum required additions / invariants |
|---|---|
| users | normalized unique email, verified_at, password_hash, status, timestamps; optional phone; no plaintext secrets |
| households | name, owner_user_id, KES currency, timestamps; enforce exactly one active owner through transactional transfer policy |
| household_members | unique active (household_id,user_id); status, role, relationship, monthly contribution, invited/accepted/removed timestamps; invited user may be null; normalize invitation email |
| household_invitations | household, inviter, target email, proposed role, token hash, expires, accepted/revoked timestamp; one valid invitation per target/household; no owner invitations |
| refresh_sessions / devices | hashed refresh token, family ID, user, expiry, rotation/revocation, device identifier hash; never raw tokens |
| otp_codes | purpose, destination, keyed digest, challenge binding, expiry, attempts, consumed/revoked; atomic verify and resend invalidation |
| categories | household, name, type, archived flag; unique normalized name/type per household |
| transactions | household, category FK, created_by, date, description, type, method, amount positive, timestamps, source link or reversal; immutable audit history; category/tenant integrity |
| budgets | household, category FK, period_month first day, allocated >= 0; unique tenant/category/month |
| goals | household, created_by, name, target > 0, target_date; saved derived from contribution entries or transactionally maintained cache |
| goal_contributions | tenant, goal, actor, amount > 0, date, operation key, reversal metadata |
| debts | household, created_by, name, original > 0, balance >= 0, monthly_payment, due_date; history-backed balance |
| debt_repayments | tenant, debt, actor, amount, date, linked transaction, idempotency key, reversal metadata |
| bills | household, created_by, name, category, amount > 0, due_date, settlement status; overdue derived from Nairobi local date; paid_at |
| bill_payments | tenant, bill, actor, amount, linked transaction, operation key, paid_at, reversal metadata; one active settlement |
| plans | code unique, canonical prices, interval, currency, enabled; version/price history where needed |
| subscriptions | one per household; plan/status, trial_start/end, period_start/end, grace_end, cancel_at_period_end, renewal_opt_in, billing_phone, version |
| invoices | subscription, tenant, amount snapshot, plan/interval snapshot, period, status, unique logical billing key, receipt/ref, paid_at; preserve history |
| payment_attempts | invoice, provider, unique checkout_request_id when available, merchant_request_id, phone masked/encrypted as appropriate, amount, state, timestamps, retry key; one live attempt per invoice |
| provider_events | deduplication key, attempt/invoice mapping, processing state, redacted payload or protected minimal evidence, timestamps |
| notification_preferences/log | per user preferences, tenant context when applicable, delivery state, provider message ID, dedupe key, safe variables (no OTPs) |
| outbox_events | durable event ID, type, minimal payload, dispatch/retry state, timestamps; transactional event creation |
| audit_events | append-only actor, tenant, action, target, outcome, request ID, timestamp, redacted metadata; application cannot update/delete |
| idempotency_keys | tenant/user/operation scoped key, request fingerprint, result reference, TTL; reject key reused with different payload |

All tenant child relations must be tenant-consistent (composite FK where practical) and indexed by household plus query dimensions. Index transaction date/category, budget month, bills due/status, subscriptions status/deadlines, OTP expiry and jobs. Atomic financial mutations use transactions with row locking or conditional updates and unique operation keys. Test simultaneous requests and cross-tenant FK substitution. Database migrations include canonical plan seed, safe repeatable fixtures and constraints. Consider PostgreSQL RLS only as independently tested defense in depth; it does not replace API authorization and must work with connection pooling/worker context. Avoid unsafe blanket tenant middleware assumptions.

## Accounting/reporting

Founder phase 2 adds account-scoped `support_tickets`/`support_messages` (customer ownership, never household-shared), `announcements`, immutable `announcement_campaigns`/`campaign_recipients`, and `announcement_dismissals`. These contain submitted support or platform communication content, not household financial records. Campaign audience is frozen at confirmed publication, delivery queues at most 100 recipients per tick and rechecks account/consent/lifecycle at send time. SQL triggers, constraints, locks, recovery and local-only broadcast boundaries are documented in `22-platform-admin.md`.
Income/expense flows derive from transaction rows; allocations/contributions are not new income/expense. If a bill/debt is settled, create linked expense in same DB transaction with settlement history. Prevent editing/deleting linked expenses directly; use audited correction workflow. Do not sum goal allocations into spending. Reports use inclusive date-only filters or explicit half-open timestamp boundaries; month is Nairobi local calendar. Avoid stale cached dashboard totals. Initial local data migration optional, explicit, transactional and idempotent after owner approval.

## UI redesign schema (2026-12-24, migration `20261224090000_ui_redesign`)
Additive only.
- `user_avatars`: one row per user; content type and bytes, at most 64 KB.
- `platform_settings`: a single row holding the display currency (`KES` or `USD`). Household and invoice KES constraints are unchanged.
- `users`: nullable `suspended_until`, `suspension_reason`, `password_reset_required_at`.
- `support_tickets.category`: nullable.

**Rollback:** redeploy the previous API, worker and web images; the previous code ignores the new tables and columns, so the schema can stay. Before rolling back, reactivate or note any timed suspensions, because the old worker will not expire them, and the old API will not enforce a forced password reset. Dropping the objects is a separate, approved data change (it deletes photos).
