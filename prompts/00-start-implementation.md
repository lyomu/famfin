# Codex initial implementation prompt

Act as a senior full-stack engineer and software architect responsible for implementing FamFin, a Kenya-focused, multi-user household budgeting SaaS. Read `AGENTS.md` and every file in `docs/` before making changes. The original specification is in `docs/00-original-specification.md`; the supplements identify contradictions and proposed implementation defaults. Do not assume proposed decisions are approved, silently change product requirements, or claim missing prototype assets exist.

Execute Phase 0 only from `docs/05-implementation-plan.md`.

1. Inspect the current repository, existing frontend/prototype, git status, dependencies, environment configuration, storage usage, data entities, components, screens and any existing backend. Preserve existing work. Create `docs/06-repository-audit.md` with actual inventory, localStorage keys, implementation gaps, design baseline and blockers. If there is no HTML prototype, report it and do not fabricate visual parity.
2. Reconcile the original and proposed decisions; list approval-required items, notably KES 299 vs 199, access states, roles, trial start, linked financial entries and M-Pesa renewal consent. Do not implement conflicting business logic until approved.
3. Establish or adapt a modular monorepo using React/Vite/TypeScript, NestJS, PostgreSQL/Prisma, Redis/BullMQ, TanStack Query and shared API types. Keep frontend, API and worker independently runnable. If existing architecture differs materially, record the migration options before changing it.
4. Provide local Docker Compose services for PostgreSQL, Redis and local email testing; .env.example without secrets, schema/config validation, real readiness/liveness endpoints, migration tooling and a documented startup workflow. Scaffold only what Phase 0 needs; no fake completed feature routes.
5. Configure lint, formatting, typecheck, test/build scripts, CI and dependency lockfile. Add minimal smoke tests and verify clean startup/build against isolated services if available. Do not use production systems, send real payment prompts or deploy anything.
6. Document proposed schema, API namespaces, tenancy strategy, source UI mapping and the next-phase plan. Update phase status with evidence, not assumptions.

At completion return: repository findings; implementation summary; files changed; exact commands executed and test results; missing assets, credentials or approvals; local run instructions; acceptance criteria passed/failed; recommended next prompt. Stop after Phase 0. If environment limitations prevent a test, state precisely which check was not run. Do not proceed to Phase 1 automatically.
