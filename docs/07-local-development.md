# Local development

Requirements: Node ≥ 22.12, pnpm 9 (`corepack enable` or `npm i -g pnpm@9.15.9`), Docker (for PostgreSQL, Redis, Mailpit), optionally Edge/Chrome for the screenshot script.

```bash
pnpm install
cp .env.example .env            # placeholders only; local docker credentials are throwaway
pnpm services:up                # postgres:5433, redis:6379, mailpit smtp:1025 ui:http://localhost:8025 (set MAILPIT_UI_PORT if 8025 is reserved by Windows)
pnpm build                      # builds contracts, config, worker, web, api (generates Prisma client)
```

The apps read **process environment** (they do not load `.env` themselves). Export the variables first, e.g. in bash `set -a; source .env; set +a`, or in PowerShell set `$env:DATABASE_URL=...` for each variable in `.env`.

Run (separate terminals):

```bash
node apps/api/dist/main.js       # http://localhost:3000/api/v1/health/ready ; Swagger http://localhost:3000/api/docs (SWAGGER_ENABLED=true, non-production only)
node apps/worker/dist/main.js    # exits non-zero if PostgreSQL/Redis are unreachable
pnpm dev:web                     # http://localhost:5173, proxies /api → :3000 (same-origin, needed for refresh cookies in Phase 1)
```

Checks:

```bash
pnpm format:check && pnpm lint && pnpm build && pnpm typecheck && pnpm test
# integration (requires services + DATABASE_URL/REDIS_URL exported):
pnpm --filter @famfin/api test:integration
pnpm --filter @famfin/worker test:integration
```

Port conflicts (Windows reserves some ranges): `POSTGRES_PORT=5434 REDIS_PORT=6380 pnpm services:up`, and point `DATABASE_URL`/`REDIS_URL` at those ports.

Database tooling (Prisma lives in `packages/db`): `pnpm db:generate`, `pnpm db:migrate` (dev, creates/applies migrations), `pnpm db:deploy` (apply existing migrations, as CI/production do). Phase 1 schema: `packages/db/prisma/schema.prisma` + migration with hand-written constraints. Migrations are reviewed SQL; production uses `prisma migrate deploy` as a separate step before deploying code. Rollback/forward-fix procedure is documented per migration from Phase 1.

Baseline screenshots of the original prototype: `node scripts/capture-baseline.mjs` (output `docs/reference-screenshots/`).

Environment variables are validated at startup by `packages/config`; failures list variable names, never values. `ENABLE_FAKE_PROVIDERS=true` is refused when `NODE_ENV=production`.

Stop services: `pnpm services:down` (add `-v` to the compose command to also delete the local DB volume).

## Phase 1 additions

Founder console (2026-12-04 addition): `/admin/login` uses separate provisioned founder access, not a household Administrator role. Provisioning, migration/recovery and isolated `pnpm --filter @famfin/api test:admin` instructions are in [22-platform-admin.md](22-platform-admin.md). No default founder account or password is seeded.

- Required secrets (see `.env.example`): `JWT_ACCESS_SECRET`, `REFRESH_TOKEN_PEPPER`, `OTP_HMAC_SECRET` — each ≥ 32 chars and distinct. Apply migrations first: `pnpm db:deploy`.
- Local email: set `EMAIL_PROVIDER=smtp-local` **and** `ENABLE_FAKE_PROVIDERS=true` for the worker, then read mail at http://localhost:8025. With the default `EMAIL_PROVIDER=none` the worker sends nothing and emails stay queued.
- End-to-end smoke (API + worker + Mailpit running): `node scripts/smoke-auth.mjs`.
- Integration tests need PostgreSQL, Redis and Mailpit up (`pnpm services:up`) and `DATABASE_URL`, `REDIS_URL`, `SMTP_HOST`, `SMTP_PORT`, `APP_BASE_URL`, `API_BASE_URL` exported. They use unique emails and a unique Redis key prefix per run, so they never need a database reset.
- OTP codes are sealed in the outbox and wiped after delivery; in dev read them from Mailpit, never from logs.
