# Local development

Requirements: Node ≥ 22.12, pnpm 9 (`corepack enable` or `npm i -g pnpm@9.15.9`), Docker (for PostgreSQL, Redis, Mailpit), optionally Edge/Chrome for the screenshot script.

```bash
pnpm install
cp .env.example .env            # placeholders only; local docker credentials are throwaway
pnpm services:up                # postgres:5433, redis:6379, mailpit smtp:1025 ui:http://localhost:8025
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

Database tooling: `pnpm db:generate`, `pnpm db:migrate` (Prisma; no models until Phase 1). Migrations are reviewed SQL; production uses `prisma migrate deploy` as a separate step before deploying code. Rollback/forward-fix procedure is documented per migration from Phase 1.

Baseline screenshots of the original prototype: `node scripts/capture-baseline.mjs` (output `docs/reference-screenshots/`).

Environment variables are validated at startup by `packages/config`; failures list variable names, never values. `ENABLE_FAKE_PROVIDERS=true` is refused when `NODE_ENV=production`.

Stop services: `pnpm services:down` (add `-v` to the compose command to also delete the local DB volume).
