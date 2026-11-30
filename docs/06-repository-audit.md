# Phase 0 — repository and prototype audit

Date: 2026-11-30 · Scope: Phase 0 only · Commit: `3af9906` on branch `phase-0-scaffold` (repo was `git init`-ed in this phase; not pushed, no remote). This hash records the Phase 0 work as committed; later doc-only edits, including this line, are in follow-up commits.

## 1. Repository findings

| Item                | Finding                                                                                                                                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Existing code       | None. The folder contained only `AGENTS.md`, `README.md`, `docs/00–05`, `prompts/00–01`. Empty repo → scaffolded as specified.                                                                                           |
| Git                 | Not a repo at start; `git init` run (no commits).                                                                                                                                                                        |
| Prototype           | **Found** at `C:\Users\gmnyo\Downloads\famfin_kenya_budget_tracker_improved_ui_v2.html`; copied unchanged to `prototype/`. 330 lines / ~50 KB, single file, vanilla JS, no dependencies, no backend. Blocker resolved.   |
| Original DOCX/PDF   | Present in Downloads (`FamFin___Full-Stack_Technical_Documentation.docx/.pdf`); not copied. Markdown conversion is `docs/00`.                                                                                            |
| Nested AGENTS.md    | None.                                                                                                                                                                                                                    |
| Env / secrets       | No `.env` present; `.env.example` has placeholders only.                                                                                                                                                                 |
| Docs touched by me  | An accidental `prettier --write` reformatted whitespace in 8 supplied files (`AGENTS.md`, `docs/00`–`05`, `prompts/01`). **Restored byte-for-byte from the original pack** at the user's request (7 identical to the pack; `docs/05` differs only by the Phase 0 tracker row). See "Incidents". |

## 2. Prototype inventory

### Screens (9) and navigation

Overview (dashboard), Transactions, Budgets, Savings goals, Loans & debts, Bills & reminders, Household, Reports, Settings. Sidebar nav (Workspace group + Preferences group), top bar with period select (This month / All time), theme toggle, "Add transaction", avatar. At ≤720px the sidebar collapses to a 72px icon rail (no mobile menu; `.mobilemenu` CSS is unused). At ≤1050px stat cards go 2-up and dashboard grids stack.

### Actions (all mutate in-memory `data`, then `save()` → localStorage → `renderAll()`)

`submitTransaction`, `deleteTransaction` (hard delete), `submitBudget` (upsert by category), `editBudget`, `submitGoal`, `contribute` (adds to `saved`), `submitDebt`, `repay` (client-side cap at balance), `submitBill`, `payBill` (status → Paid), `submitMember`, `removeMember`, `exportCSV` (client-side, all transactions), `backupData` (JSON download), `resetDemo`, `clearData`, `toggleTheme`.

### Storage

| Key               | Content                                          | Disposition                                           |
| ----------------- | ------------------------------------------------ | ----------------------------------------------------- |
| `famfin_demo_v1`  | Entire app data incl. sample data                | Replaced by API. Never auto-imported (D09).           |
| `famfin_theme`    | `light` / `dark`                                 | **Kept** (only allowed localStorage use). Same key.   |

### Entities (match spec §2; IDs are `Date.now()` numbers)

transactions(id, date, description, category, method, type, amount) · budgets(id, category, allocated) · goals(id, name, target, saved, date) · debts(id, name, original, balance, monthly, due) · bills(id, name, category, amount, due, status Upcoming/Paid) · members(id, name, relationship, role Owner/Contributor/Viewer/Administrator, contribution).

### Reusable UI (class names to keep)

`.card .btn(.secondary/.green/.danger/.small) .pill(.green/.red/.amber) .table .tablewrap .track/.fill(.warn/.good) .progressrow .modalback/.modal .toast .field/.formgrid .notice .goal .stats .transaction/.ticon .chart/.barcol/.bar .theme-toggle .avatar .sidebar .nav .main .topbar`. Design tokens are CSS variables in `:root` with a `html[data-theme="dark"]` override block.

### Design baseline

Prototype CSS (lines 7–103) was ported **verbatim** to `apps/web/src/styles/prototype.css`. Reference screenshots of all 9 pages × light/dark × desktop(1440)/mobile(390) = 36 PNGs in `docs/reference-screenshots/` (regenerate: `node scripts/capture-baseline.mjs`; needs Edge/Chrome). The date label is masked magenta for stability. Note: full-page captures show the fixed sidebar only to viewport height — a capture artefact, not a prototype bug.

## 3. Prototype defects / gaps (decisions needed before parity work)

Visually confirmed from screenshots where marked ✔.

**Bugs in the baseline** (propose fixing deliberately in Phase 2 and recording as approved deviations):

1. Category mismatch: sample data/budgets use "Housing", "Food"; the transaction form uses "Housing & rent", "Food & groceries" → new transactions never count toward budgets. Fixed structurally by D07 (category FK).
2. ✔ Dark-theme selector leak: `html[data-theme="dark"] .staticon,.ticon{…}` — second selector unscoped → `.ticon` is dark-filled in light mode (visible in dashboard screenshots).
3. ✔ Cash-flow legend inverted for current month (legend: income navy / expenses light; code: income light, expense navy for November). Chart history Jun–Oct is hard-coded fake data; the chart card also stretches to row height leaving empty space.
4. Hard-coded: month `2026-11`, "November 2026" pill, avatar "SN", "Nalianya household", "Good morning". Household-name input does nothing.
5. Default date uses `toISOString()` (UTC) → wrong day in Nairobi 00:00–03:00. Spec requires Africa/Nairobi.

**Conflicts with product rules:** float math (`+value`); "Available balance" card implies cash balance (spec: no cash-balance claim without accounts) → relabel e.g. "Net (income − expenses)"; bill/debt/goal actions create no linked expense (D06) and goals have no history; no `overdue` bill status; hard delete of transactions; roles are labels only, members have no email/invite; reports are all-time while dashboard has a period selector; CSV has no formula-injection protection; Settings "Restore sample"/"Clear data" must not exist against a real backend; logo glyph "₭" is the Lao kip sign.

**Accessibility:** labels not bound to inputs; modal lacks `role="dialog"`, focus trap, Esc; close button has no accessible name; toast not `aria-live`; `confirm()`/`alert()` used; no keyboard-accessible mobile nav; contrast of muted text unmeasured.

**Missing screens:** sign-up, OTP verify, login, forgot/reset, plan & billing, paywall, trial banner, notification preferences, invitations.

## 4. Decision register status

No approvals have been given. All of D01–D12 remain **proposals**; no conflicting business logic has been implemented. Approval record: _none yet_ — record dated approvals in `docs/01-product-decisions.md`.

| Needs approval before…    | Decisions                                          |
| ------------------------- | -------------------------------------------------- |
| Phase 1 (identity)        | D02 trial start, D03 multi-household, D04 access states, D11 step-up / email change |
| Phase 2 (core)            | D05 role matrix, D07 categories/budget rules; **plus prototype deviations §3 items 1–5, "Available balance" relabel** |
| Phase 3                   | D06 linked entries/corrections, D09 localStorage import |
| Phase 5 (billing)         | D01 KES 299 vs 199, D08 renewal consent/phone, D12 providers |
| Launch                    | D10 retention/export/deletion; Kenya privacy/legal review |

D01 note: `.env.example` deliberately omits plan prices; prices live in the DB catalog only (docs/04).

## 5. What was built (Phase 0 only)

```
apps/api        NestJS 12 (ESM), /api/v1, ValidationPipe whitelist+forbidNonWhitelisted, CORS exact origins,
                Swagger at /api/docs (dev only), GET /health/live, GET /health/ready (real PG + Redis probes, 503 if down)
apps/worker     BullMQ worker, fails fast if PG/Redis down; one `system` queue with a `ping` smoke job. No business jobs.
apps/web        Vite + React 19 + TS + TanStack Query. Prototype CSS ported verbatim; theme toggle (localStorage = theme only);
                a "Backend status" card driven by the real readiness endpoint. No feature screens, no fake data.
packages/config env schema (zod) shared by API+worker; probes. Refuses prod + ENABLE_FAKE_PROVIDERS, prod wildcard/empty CORS.
packages/contracts shared health types (OpenAPI-generated types start Phase 1)
infra/docker-compose.yml  postgres:16, redis:7, mailpit (loopback-bound; host ports via POSTGRES_PORT (default 5433) / REDIS_PORT)
.github/workflows/ci.yml  format, lint, build, typecheck, unit, integration (real PG+Redis services), pnpm audit (high)
scripts/capture-baseline.mjs   screenshot baseline of the prototype
prototype/      untouched copy of the original HTML
```

### Stack decisions and deviations (record)

- **pnpm 9.15.9**, Node ≥22.12 (dev used 24.12), committed `pnpm-lock.yaml`.
- **TypeScript pinned to 5.9.x**, not 7.x: `typescript-eslint` 8.74 supports `<6.1`. **Prisma 7.10.1** (stable) not the 8.0 RC. ESLint 9.39 (flat config).
- **Nest 12 is ESM-only** → API/worker are `"type":"module"` with `.js` import specifiers. Tests use Node's built-in test runner on `tsc` output (no Jest/ts-jest/ESM friction, no extra dependency). Revisit if test ergonomics become a problem.
- **Worker is plain Node + BullMQ, not a Nest app** (docs propose Nest). Nothing to inject yet; becoming a Nest context in Phase 1 when domain modules are shared is the planned migration (low cost).
- Readiness uses direct `pg`/`ioredis` probes; Prisma has **no models yet** (datasource + generator only; client generated into gitignored `src/generated`). Models arrive in Phase 1.
- `pnpm.overrides.effect >=3.22.1 <4` added to clear a **high** ReDoS advisory (GHSA-7589-6fvf-x4pw) pulled in transitively by the Prisma CLI config package. Remove when Prisma ships a patched dependency.
- `mailpit` image tag is `latest` (unpinned) — local-dev only; pin before relying on it in CI.
- Helmet/CSP, rate limiting, `X-Powered-By` removal: Phase 1 (no auth surface yet).

## 6. Schema plan (to implement from Phase 1; docs/02 is the contract)

Phase 1 migration 1: `users`, `households`, `household_members` (unique active (household, user); one owner), `household_invitations`, `refresh_sessions`, `otp_codes` (HMAC digest), `subscriptions` (trial only), `plans` (canonical seed pending D01), `audit_events` (append-only; app role has INSERT only), `idempotency_keys`, `notification_preferences/log`, `outbox_events`.
Phase 2: `categories`, `transactions`, `budgets`. Phase 3: `goals`, `goal_contributions`, `debts`, `debt_repayments`, `bills`, `bill_payments`. Phase 5: `invoices`, `payment_attempts`, `provider_events`.
Rules: UUID PKs, `numeric(14,2)` money (decimal strings in API), `date` for local calendar fields, `timestamptz` UTC, composite (household_id, id) FKs for tenant consistency, CHECK constraints in reviewed SQL. Tenancy: server-side membership check on every request via guard resolving active household; RLS only as tested defense in depth.

## 7. API namespaces

`/api/v1`: `health`, `auth`, `users/me`, `households` + `household`, `categories`, `transactions`, `budgets`, `goals`, `debts`, `bills`, `reports`, `billing`, `notifications`. Only `health` exists today.

## 8. Source UI → target mapping (for Phases 2–3)

| Prototype                                                    | Target                                                        |
| ------------------------------------------------------------ | ------------------------------------------------------------- |
| `data.transactions` + `submit/deleteTransaction`             | `useTransactions` + `POST/DELETE /transactions` (delete → audited reversal for linked) |
| `data.budgets` + `submitBudget/editBudget`                   | `useBudgets` + `/budgets` keyed by (categoryId, periodMonth)  |
| `data.goals` + `contribute`                                  | `/goals`, `POST /goals/:id/contribute` (history table)        |
| `data.debts` + `repay`                                       | `/debts`, `POST /debts/:id/repay` (+ linked expense)          |
| `data.bills` + `payBill`                                     | `/bills`, `PATCH /bills/:id/pay` (+ linked expense, overdue derived) |
| `data.members` + `submitMember/removeMember`                 | invitations + `/household/members`, server roles              |
| `renderDashboard/renderReports` aggregates                   | `GET /reports/summary` (server, decimal math)                 |
| `exportCSV/backupData`                                       | `GET /reports/export.csv|json` (full dataset, safe encoding)  |
| `resetDemo/clearData`, `famfin_demo_v1`                      | removed (D09)                                                 |
| theme toggle / `famfin_theme`                                | kept as-is                                                    |

## 9. Next-phase plan (Phase 1 — do not start until gate review)

Prisma models + first migration → signup/verify/login/reset/refresh/logout with Argon2id, HMAC OTP, refresh rotation/reuse detection → outbox + worker mail via Mailpit → invitations, active-household switch → RBAC + subscription entitlement guard (trial only) → audit → real-DB E2E negative tests. Preconditions: D02, D03, D04, D11 approved; add Playwright (system Edge/Chrome via `playwright-core` already installed).

## 10. Phase 0 acceptance criteria

| Criterion (docs/05 exit gate)                                | Result |
| ------------------------------------------------------------ | ------ |
| Fresh clone runs                                             | **Partial** — verified on this machine's working tree, not on a clean clone (see commands §11). `pnpm install --frozen-lockfile` not run. |
| build / lint / typecheck pass                                | **Pass** |
| Health checks use real dependencies                          | **Pass** (integration test + manual curl against real Docker PG/Redis) |
| No secrets                                                   | **Pass** by inspection (placeholders/throwaway local creds only); automated secret scan **not run** |
| Prototype baseline recorded or blocked explicitly            | **Pass** (inventory + 36 screenshots) |
| Open decisions recorded                                      | **Pass** (§4) |
| CI configured                                                | Written, **never executed** (no remote) |

## 11. Commands run and results

| Command                                                                 | Result |
| ----------------------------------------------------------------------- | ------ |
| `pnpm install` (several)                                                | OK; lockfile committed-ready |
| `pnpm format:check`                                                     | pass (after ignoring supplied docs) |
| `pnpm lint`                                                             | pass, 0 problems |
| `pnpm build`                                                            | exit 0 (contracts, config, worker, web, api) |
| `pnpm typecheck`                                                        | exit 0 |
| `pnpm test`                                                             | pass: config 5/5, worker 2/2, web 1/1, api 3/3 (12 total) |
| `docker desktop start`; `pnpm services:up`                              | first attempt failed: host port 5432 forbidden by Windows → made ports configurable (default 5433); second attempt: postgres, redis, mailpit all healthy |
| `pnpm --filter @famfin/api test:integration`                            | pass 1/1 (real PG + Redis readiness) |
| `pnpm --filter @famfin/worker test:integration`                         | pass 1/1 (BullMQ job through real Redis) |
| `prisma migrate status` (real DB)                                       | connects; "No migration found" (expected) |
| `node apps/api/dist/main.js` + `curl /api/v1/health/ready`              | 200 `{status:ok, postgres ok, redis ok}`; `/api/docs` 200; missing `DATABASE_URL` → refuses to start |
| `pnpm audit --audit-level high` (prod and all)                          | no known vulnerabilities (after `effect` override; was 1 high) |
| `docker compose config -q`                                              | valid |
| `node scripts/capture-baseline.mjs`                                     | 36 screenshots |

**Also verified:** `vite dev` on :5173 with the API on :3000 — `/api/v1/health/ready` through the proxy returned 200, and headless Edge rendered the "Backend status" card with PostgreSQL ok / Redis ok (one 404 console error, assumed favicon, not investigated). Dev servers were stopped afterwards.

**Not run:** CI workflow; clean-clone install; secret scanning tool; Playwright E2E (none exist yet); worker process manually started against Redis (only integration test); accessibility checks.

## 12. Incidents

- `pnpm format` (prettier `--write .`) rewrote whitespace in 8 supplied docs (earlier text said 7; it was 8) before they were added to `.prettierignore`. Content was unchanged. A first restore attempt was blocked by the permission classifier and not retried; after the user explicitly asked, the originals were copied back from `FamFin_Codex_Implementation_Pack` (verified with `cmp`), and the `docs/05` tracker row was re-applied. Commit `3af9906` contains the reformatted versions; the restore is a later commit.

## 13. Blockers / needs from the product owner

Approvals D01–D12 (esp. D02/D03/D04/D11 for Phase 1); approval of prototype-bug deviations (§3); production host/domain/email provider (D12); legal/privacy review (D10) before launch. No credentials were needed or used.
