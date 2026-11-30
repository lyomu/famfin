# Phase 3 implementation report

**Status:** implemented on `phase-3-goals-debts-bills`; awaiting tests and gate review. This was a codework-only session. No tests, lint, typecheck, build, migration deploy/diff, browser walkthrough, or audit were run.

## Delivered

- Prisma models and a SQL migration for goals and contributions, debts and repayments, and bills and payments. The migration adds tenant composite foreign keys, money and state checks, a unique active bill payment index, and transaction source constraints. It includes rollback/recovery notes.
- Household-scoped REST routes, response DTOs, and Swagger annotations for the three domains. Owner and Administrator can mutate; Contributor and Viewer can read. Parent rows are locked for figure-changing operations; goal/debt caches are recomputed in SQL. Repayments and bill payments create one linked expense; reversals retain history and soft-delete the expense in the same transaction.
- Shared idempotency support for the six new figure-changing operations and the existing transaction creation flow. Linked transactions now expose `linked` and `source`.
- Summary `position` figures, filtered CSV export, full household JSON export, and an `export` access level so an Owner can export after expiry/cancellation. Both exports record count-only audit metadata.
- Goals, Debts, Bills, Household, and Reports pages with role-aware actions, forms, history, and download controls; dashboard savings and upcoming bills panels. The existing theme-only browser storage rule remains.

## Files and areas

Schema: `packages/db/prisma/schema.prisma`, `packages/db/prisma/migrations/20261130210000_goals_debts_bills/migration.sql`.

API: `apps/api/src/{goals,debts,bills,reports}/`, `common/{idempotency.service,finance-operations,swagger}.ts`, `app.module.ts`, `finance/{finance.service,finance.controller,responses}.ts`, `entitlement/entitlement.ts`, `common/decorators.ts`.

Web: `apps/web/src/pages/{Goals,Debts,Bills,Household,Reports,finance-shared}.ts*`, `api/{goals,debts,bills,reports,transactions,households,client}.ts`, `App.tsx`, `pages.tsx`, `components/ui.tsx`.

No dependency, lockfile, provider, environment-variable, or production configuration change was made.

## Decisions I made — owner review

1. Bills are filtered, status-sorted, and paginated after a tenant-scoped database read because paid status depends on active payment history. This is simple and correct for small households; a large bill set would need a SQL query or materialized approach.
2. JSON export is emitted in 500-parent-row sections. Each goal, debt, or bill includes its full nested history. One unusually large history can exceed the intended section memory bound.
3. The full JSON export retains database field names and timestamp serialization; it is a recovery/export artifact with `schemaVersion: 1`, not the public camelCase API shape.
4. Replaying a bill reversal key loads the bill's current state. If the bill is paid again before replay, the response can reflect the new payment, although the reversal does not execute twice. The idempotency record is still tied to the original payment ID. This needs a specific test and a contract decision if an immutable response is required.

## Verification and limits

Commands run during implementation: `pnpm db:generate` initially failed because Prisma required a composite unique key on the linked transaction relation; after adding `@@unique([householdId, transactionId])` to repayment and payment models, `pnpm db:generate` completed. Targeted `pnpm exec prettier --write` formatted edited code. Read-only `git status`, `rg`, and file inspection were used for static review.

No tests or checks were run, following the owner's codework-only instruction. The new migration has **not** been applied or compared with the Prisma schema; runtime behavior, type compatibility, visual parity, and accessibility remain unverified. Do not call this release-ready. Use [the Phase 3 test guide](11-phase-3-test-guide.md) in the separate verification session. Phase 4 has not started.
