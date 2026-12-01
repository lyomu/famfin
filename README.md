# FamFin

A Kenya-focused household budgeting web app. A household shares transactions, budgets, savings goals, debts and bills; members have server-enforced roles; the household pays a FamFin subscription (30-day free trial, then KES 299/month or KES 2,999/year) through M-Pesa STK Push.

FamFin is **not a bank, wallet, payment intermediary or lender**. M-Pesa is used only to collect FamFin subscription fees. Household bill payments and debt repayments are _recorded_, never sent to third parties.

> **Status: pre-release.** Phases 0–6 are implemented and verified locally with fake providers. The Phase 6 release gate is still open (see [Project status](#project-status)). Live M-Pesa is deliberately impossible to enable, and nothing has been deployed.

## Features

- **Identity and tenancy:** email/password with email OTP (signup, new-device login, password reset), rotating refresh sessions, multi-household membership with an explicit active household, invitations, and roles (Owner, Administrator, Contributor, Viewer) enforced on the server.
- **Finance:** categories, transactions, monthly budgets, dashboard, savings goals, debts, bills, reports, CSV and full-household JSON export. Money is `numeric(14,2)` and decimal strings end to end; dates are computed in Africa/Nairobi.
- **Notifications:** transactional email through a durable outbox and BullMQ worker (OTP, trial, bill-due, budget-threshold, billing, ownership/closure), with per-user preferences and send-time recipient re-checks.
- **Subscription billing:** server-side catalog, invoice snapshots, owner-only subscribe/retry/cancel, renewal opt-in, grace period, paywall with owner recovery. A payment callback is never trusted on its own: the worker independently queries the provider and fails closed on any mismatch.
- **Privacy and data rights (D10):** own-data export, erasure-request log, two-party ownership transfer, household closure, retention holds and a disabled-by-default retention job.

## Architecture

| Part                | Technology                                                                      |
| ------------------- | ------------------------------------------------------------------------------- |
| `apps/web`          | React, Vite, TypeScript, TanStack Query. Preserves the original prototype's CSS |
| `apps/api`          | NestJS REST API, Swagger (non-production)                                       |
| `apps/worker`       | BullMQ worker: outbox dispatch, schedulers, billing reconciliation, retention   |
| `packages/db`       | Prisma 7 and PostgreSQL, hand-reviewed SQL migrations                           |
| `packages/config`   | Validated environment, billing provider adapters (fake and Daraja sandbox)      |
| `packages/mail`     | Email templates, sealed-payload helpers, SMTP provider                          |
| `packages/contracts`| Shared API contracts                                                            |
| `e2e`               | Playwright browser tests                                                        |

PostgreSQL is the system of record, Redis backs BullMQ and rate limiting, and Mailpit receives local email. Every tenant-scoped query, write, export and job is checked against active membership on the server; the client's household id and role are never trusted.

## Quick start

Requirements: Node 22.12+, pnpm 9, Docker.

```bash
pnpm install
cp .env.example .env              # placeholders only
pnpm services:up                  # Postgres :5433, Redis :6379, Mailpit UI :8025
```

The apps read the **process environment**, not `.env`. Load it into your shell (bash: `set -a; source .env; set +a`), and for local fake email and billing also set:

```bash
ENABLE_FAKE_PROVIDERS=true EMAIL_PROVIDER=smtp-local BILLING_PROVIDER=fake
```

```bash
pnpm db:generate && pnpm db:deploy && pnpm build
pnpm dev:api        # http://localhost:3000/api/v1/health/ready, Swagger at /api/docs
pnpm dev:worker
pnpm dev:web        # http://localhost:5173
```

Open http://localhost:5173, sign up, and read the 6-digit code in Mailpit at http://localhost:8025.

**Fake payment outcomes** (local only): a Kenyan mobile number whose last three digits are `000` succeeds, `001` is cancelled, `002` insufficient funds, `003` stays pending, `004` succeeds after 90 s, `005` returns a wrong amount, `006` simulates an unconfirmed initiation. No real network call is ever made.

Details, port overrides and Windows notes are in [`docs/07-local-development.md`](docs/07-local-development.md).

## Testing

```bash
pnpm lint && pnpm build && pnpm typecheck && pnpm typecheck:e2e && pnpm test
pnpm --filter @famfin/api test:integration      # real PostgreSQL + Redis
pnpm --filter @famfin/worker test:integration   # real PostgreSQL + Redis + Mailpit
pnpm e2e                                        # Playwright; starts its own local stack
```

Integration tests need the services up and the environment exported (see `docs/07-local-development.md`). `pnpm typecheck` resolves workspace packages through their built output, so run `pnpm build` first after changing a shared package.

Migrations are verified with `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` against both the dev database and a freshly migrated one.

## Safety rules

- `MPESA_ENV=live` is rejected at startup. Only a Daraja **sandbox** adapter and an explicit local fake exist.
- Fake providers (`ENABLE_FAKE_PROVIDERS`) are refused when `NODE_ENV=production`; production also rejects placeholder secrets and wildcard CORS.
- A sandbox query success without independently confirmed checkout, merchant, amount, currency and receipt stays in reconciliation and never grants access.
- Secrets, OTPs, tokens and financial data are not logged. Scripts that touch databases (`scripts/backup-restore-drill.mjs`, `scripts/load-baseline.mjs`) refuse anything but loopback, disposable databases and require an explicit opt-in variable.
- The retention job is off unless `RETENTION_JOBS_ENABLED=true`, and household or account deletion is not automated.

## Project status

Work proceeds in gated phases tracked in [`docs/05-implementation-plan.md`](docs/05-implementation-plan.md).

| Phase | Scope                                                         | State                               |
| ----- | ------------------------------------------------------------- | ----------------------------------- |
| 0–4   | Scaffold, identity and tenancy, finance, notifications        | Verified with conditions            |
| 5     | Subscription billing (sandbox and fake only)                  | Local gate closed                   |
| 6     | Privacy, retention, hardening                                 | Code verified locally; gate open    |

Still required before any launch: operator tooling to place and release retention holds and review erasure requests, Kenya-specific legal and privacy review, a hosted CI run, a monitored staging environment, production load and abuse testing, backup restore in staging, and separate written approval for any live payment path.

## Documentation

| Doc                                                                | Contents                                      |
| ------------------------------------------------------------------ | --------------------------------------------- |
| [`docs/00-original-specification.md`](docs/00-original-specification.md) | Original requirements                    |
| [`docs/01-product-decisions.md`](docs/01-product-decisions.md)     | Decisions and the dated approval record       |
| [`docs/02-architecture-data.md`](docs/02-architecture-data.md)     | Stack, schema, financial invariants           |
| [`docs/03-api-permissions.md`](docs/03-api-permissions.md)         | API contracts and role rules                  |
| [`docs/04-security-billing-operations.md`](docs/04-security-billing-operations.md) | Auth, payments, privacy, release safeguards |
| [`docs/17-phase-6-decisions.md`](docs/17-phase-6-decisions.md)     | D10 retention, export, transfer, deletion     |
| [`docs/18-phase-6-report.md`](docs/18-phase-6-report.md)           | Phase 6 verification and residual risks       |
| [`docs/19-backup-restore-runbook.md`](docs/19-backup-restore-runbook.md) | Backup and restore procedure            |
| [`docs/21-phase6-load-baseline.md`](docs/21-phase6-load-baseline.md) | Scheduler throughput baseline              |

Contributor and agent rules are in [`AGENTS.md`](AGENTS.md). Per-phase reports, test guides and handovers are alongside the docs above.

## License

No license has been chosen. All rights reserved by the owner until one is added.
