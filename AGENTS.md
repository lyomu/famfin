# FamFin — repository instructions

FamFin is a Kenya-focused household budgeting SaaS. Preserve the supplied prototype's visual identity and build a real, household-scoped backend. It is not a bank, wallet, payment intermediary or lending product. M-Pesa collects FamFin subscription fees only; household bill payments and debt repayments are recorded, not sent to third parties.

## Read before implementation

- `docs/00-original-specification.md`: original requirements and UI entity fields.
- `docs/01-product-decisions.md`: proposed resolutions, defaults and approval gates. Explicit user-approved decisions supersede these proposals; never silently resolve a material conflict.
- `docs/02-architecture-data.md`: stack, schema and financial invariants.
- `docs/03-api-permissions.md`: REST contracts, role rules and access policy.
- `docs/04-security-billing-operations.md`: auth, payments, privacy, release safeguards.
- `docs/05-implementation-plan.md`: phase gates and acceptance criteria.

## Working rules

- Inspect existing repo, git status, prototype and existing instructions first. Do not overwrite existing code, uncommitted changes or nested AGENTS.md. If repo is empty, scaffold as specified. If prototype is missing, flag the blocker; do not invent a replacement design or claim visual parity.
- Use React/Vite/TypeScript, NestJS, PostgreSQL/Prisma, Redis/BullMQ unless the user approves a different stack. Prefer maintained compatible stable versions and a committed lockfile. No unnecessary microservices or new dependencies.
- All tenant-scoped queries, writes, aggregates, exports and job handlers must enforce active membership and tenant identity on the server. Never trust a household ID or role from a client without validation. Deny by default. Never use floating-point money arithmetic.
- Never expose secrets, OTPs, financial data or tokens in logs or commit credentials. Do not use production credentials/data; local fake providers must be explicitly enabled and impossible to enable accidentally in production. No real payments or live deployment without approval.
- Preserve current visual layout, CSS variables, light/dark theme, components, responsive behavior and navigation. Implement reusable accessible UI; no hard-coded financial data or fake successful actions. Only harmless preferences such as theme may remain in localStorage.
- Keep API DTOs, Swagger, tests and migrations synchronized. Use real PostgreSQL for integration tests. Document schema migrations, rollback/recovery, environment variables and new design decisions.
- Work one phase at a time. Run relevant lint, typecheck, build, unit, integration and E2E checks; never claim tests were run when they were not. Update phase tracker with commands/results, remaining blockers, files changed and next phase. Do not proceed automatically across phase gates.
