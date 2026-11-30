# Phase 1 — identity and household tenancy: report

Date: 2026-11-30 · Branch: `phase-1-identity-tenancy` · Status: **implemented, awaiting human gate review** · Commit: see `git log` (recorded after review)

Approvals used: D02, D03, D04, D11 approved as proposed on 2026-11-30 (`docs/01-product-decisions.md`, "Approval record"). Nothing else was assumed approved: D01, D05–D10, D12 remain proposals.

## What was built

| Area | Delivered |
| --- | --- |
| Schema | Migration `20261130121744_identity_tenancy`: users, households, household_members, household_invitations, devices, refresh_sessions, otp_codes, subscriptions (trial), audit_events, outbox_events, notification_log. Hand-written SQL: normalised-email CHECKs, one active owner per household, one active membership per user/household, one live invitation per target, one live OTP per user+purpose, no-owner-invitation CHECK, **append-only audit trigger** (UPDATE/DELETE/TRUNCATE rejected). Rollback/recovery notes are at the bottom of the migration file. |
| Packages | `@famfin/db` (Prisma schema, migrations, client — moved out of the API so the worker shares it), `@famfin/mail` (sealed payloads, templates, SMTP-local provider), config env schema extended (secrets, rate limits, provider gate). |
| Auth | Signup (user + household + owner + 30-day trial + OTP in one transaction), email OTP verify, resend, login with new-device step-up, refresh with rotation and reuse detection, logout, forgot/reset (revokes all sessions), password change (re-auth, other sessions end). Argon2id; 15-min HS256 access JWT in memory; 30-day refresh in an HttpOnly, SameSite=Strict, path-scoped cookie; random device cookie → device hash. |
| OTP | CSPRNG 6 digits, keyed HMAC digest bound to challenge+purpose+destination, 10/15 min TTL, max 5 attempts, atomic consume, resend replaces the code, 60 s cooldown + 5/h cap per destination (Redis), constant-time compare. |
| Tenancy / RBAC | Deny-by-default global guards (throttle → authenticate → household/role/entitlement). Household and role come from the DB (active membership of the session's active household) on **every** request — never from the client or the token. 404 for other tenants' resources. |
| Households | list, switch (D03), get/patch, members, invitations (create/list/revoke/accept), member patch/remove. Invitee signs up with a token → no household, no trial (D02/D03); accept is bound to the invitee's verified email. |
| Entitlement | `effectiveStatus()` from timestamps (trial → expired exactly at 30 days; paid transitions implemented and unit-tested for Phase 5); D04 matrix enforced by the guard; `GET /billing/status` (read-only). |
| Outbox / worker | Transactional outbox; OTP code and invitation token sealed (AES-256-GCM, key derived by HKDF, AAD = event id) and **wiped after delivery/expiry/failure**; worker polls the DB outbox → BullMQ → dispatch with row lock; rechecks at send time that the OTP is still live/unsuperseded and the invitation is not revoked; backoff 1 m/10 m then fail; poison events fail permanently; masked recipients in `notification_log`. |
| Audit | auth.*, household.*, authz.role_denied events (redacted; no passwords/OTPs/tokens). |
| Safeguards | Standard error shape `{code,message,requestId,fieldErrors?}`, request ids, no `X-Powered-By`, `Cache-Control: no-store`, whitelist+forbidNonWhitelisted DTOs, CSRF origin check on cookie endpoints, per-IP throttle on auth routes. |

## Endpoints (all under `/api/v1`)

`POST /auth/signup|otp/verify|otp/resend|login|refresh|logout|password/forgot|password/reset` · `GET /users/me`, `GET /users/me/sessions`, `DELETE /users/me/sessions/:id`, `POST /users/me/password/change` · `GET /households`, `POST /households/:id/switch` · `GET|PATCH /household`, `GET /household/members`, `GET /household/invitations`, `POST /household/invite`, `POST /household/invitations/accept`, `DELETE /household/invitations/:id`, `PATCH|DELETE /household/members/:id` · `GET /billing/status` · `GET /health/live|ready`. Swagger at `/api/docs` (non-production, `SWAGGER_ENABLED=true`).

## Deviations from the proposed contracts (please review)

1. `POST /auth/signup` returns **202** (not 201) with a challenge id, identical for new and existing emails (no enumeration). Verify/reset take `challengeId` instead of `email`.
2. `household_members` only holds real users; pending invitees live in `household_invitations` (docs/02 allowed either).
3. No `plans` table yet (D01 not approved); `subscriptions.plan_code` is a nullable placeholder.
4. `idempotency_keys` deferred to Phase 2 (first financial mutations).
5. Expired/canceled households are blocked (402) from **all** household routes, including member management and invitations, because D04 only exempts auth, switching, billing/status, security settings and data-rights. The owner can still reach billing status.
6. Administrators may invite/modify/remove other non-owner members including other administrators (D05 text: admin cannot grant owner or remove owner). Nobody can change their own role.

## Not implemented (explicit deferrals)

- **Web UI for auth** (sign-up, verify, login, reset screens, trial banner, household switcher). Phase 1's prompt scopes the backend; the web app is still the Phase 0 shell. Visual parity is untouched. Recommend doing the auth screens at the start of Phase 2 or as a short "1b".
- Email/phone change flows (D11 "reauth for sensitive changes; verify new address, alert old") — only password change exists. Phone/SMS deferred by D11.
- Leave-household for non-admin members, ownership transfer, household deletion, data export/deletion (D10).
- `welcome`, `trial_*`, billing, reminder and alert templates (Phase 4). Only `otp_code` and `member_invited` exist.
- Browser (Playwright) E2E. The Phase 1 gate scenarios are covered by HTTP-level integration tests against the real API, PostgreSQL, Redis and Mailpit instead.
- CSP/HSTS headers (set at the reverse proxy / Phase 6), `trust proxy` configuration, Sentry.

## Known risks / tradeoffs

- **Concurrent refresh = logout.** Two tabs presenting the same refresh cookie at once look like token reuse and revoke the session family. Correct and safe, but harsh; a short reuse-grace window or a client-side refresh lock (Phase 2 web) should mitigate it.
- **Timing side channel on signup/forgot.** Existing vs new emails still differ in latency (the new-account path hashes a password and writes rows). Bodies and status codes are identical; timing is not equalised. Login does equalise via a dummy hash.
- **Resend resets the attempt counter** on the same challenge; bounded by 5 sends/hour/destination (≤25 guesses/hour against 10^6 codes).
- **Rate limits use `req.ip`.** Behind a proxy/load balancer set Express `trust proxy` correctly or all clients share one bucket.
- **Audit immutability is a trigger**, which a database superuser can disable. Production must run the API as a least-privilege role (no TRIGGER/ALTER on `audit_events`); also keep the role without TRUNCATE.
- Outbox delivery latency is the worker poll interval (2 s). `mailpit` image tag is `latest` (local/CI only).
- No automated secret scanner or ZAP/SAST run yet (Phase 6).

## Defects found and fixed during the phase

- Smoke run exposed a **poison-message loop** (an outbox event sealed with a different key threw on every poll). Now fails permanently, wipes its secret, and has a regression test.
- The generated Prisma client path moved to `packages/db`; `.gitignore`/Prettier/ESLint still pointed at `apps/api` (could have committed generated code). Fixed.
- Two initial test assumptions were wrong (superseded OTP after an unverified login; 31-day-old refresh token) — tests corrected; the API behaviour was right.

## Commands and results (this machine, Docker services up, 2026-11-30)

| Command | Result |
| --- | --- |
| `pnpm format:check` / `pnpm lint` | pass / pass |
| `pnpm build`, `pnpm typecheck` | exit 0 |
| `pnpm test` (unit) | pass: mail 4, config 8, web 1, worker 2, api 9 (6 entitlement-state tests + 3 health) = 24 |
| `pnpm --filter @famfin/api test:integration` | **46/46** (auth 30, tenancy 15, health 1), real PostgreSQL + Redis |
| `pnpm --filter @famfin/worker test:integration` | **9/9** (dispatch 7, real SMTP→Mailpit 1, BullMQ ping 1) |
| `prisma migrate deploy` on an empty scratch DB | applied; 12 tables, 4 partial unique indexes present; DB dropped afterwards |
| `prisma migrate diff` schema vs DB | no difference |
| `node scripts/smoke-auth.mjs` with real API + worker processes and Mailpit | all 7 steps ok (signup → email via worker → verify → authenticated → trial → refresh) |
| `pnpm audit --audit-level high` | no known vulnerabilities |
| `.env.example` validated against the real env schema | valid |

**Not run:** CI (never executed; no remote), clean-clone `pnpm install --frozen-lockfile`, browser E2E, load/performance, secret scanner, tests on Node 22 (developed on Node 24.12; CI targets 22), Windows-vs-Linux differences in `@node-rs/argon2` prebuilds.

## Acceptance (docs/05 Phase 1 gate)

| Gate item | Result |
| --- | --- |
| Real DB E2E: signup | ✔ (integration + smoke) |
| invite acceptance, switch | ✔ |
| revocation (removed member, logout, password reset, reuse) | ✔ immediate despite unexpired access token |
| OTP expiry / replay / attempts / rate limit | ✔ |
| session rotation / reuse | ✔ |
| cross-tenant read/write | ✔ (member/invitation/switch/mass-assignment/spoofed selectors) |
| no access before verification | ✔ |
| no live provider needed | ✔ (Mailpit only; `EMAIL_PROVIDER=none` default; fake provider impossible in production by schema) |
| Gate wording "E2E" | **Partial** — HTTP-level, not browser-level |

## Env variables added

`JWT_ACCESS_SECRET`, `REFRESH_TOKEN_PEPPER`, `OTP_HMAC_SECRET` (≥32 chars, distinct, no placeholders in production), `EMAIL_PROVIDER` (`none`|`smtp-local`), `EMAIL_FROM_ADDRESS`, `SMTP_HOST`, `SMTP_PORT`, `REDIS_KEY_PREFIX`, `RATE_LIMIT_AUTH_PER_MINUTE`, `OTP_RESEND_COOLDOWN_SECONDS`, `OTP_MAX_SENDS_PER_HOUR`. See `.env.example`.

## Migration rollback / recovery

Forward-fix is preferred. The migration only creates new objects; the manual teardown order is in the comment at the end of `packages/db/prisma/migrations/20261130121744_identity_tenancy/migration.sql`. Production deploys use `prisma migrate deploy` as a separate reviewed step before the new API/worker; restore-from-backup is the recovery path for data loss (not rehearsed — Phase 6).

## Next phase

Phase 2 — categories, transactions, budgets, dashboard. Needs D05 (role matrix, esp. Contributor rules) and D07 (categories, budget rules) approved, plus approval of the prototype-deviation list in `docs/06-repository-audit.md` §3. Recommended first step: the web auth screens and a client refresh lock. **Do not proceed automatically.**
