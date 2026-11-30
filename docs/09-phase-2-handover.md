# Phase 2 handover — transactions, budgets, dashboard, and the web app shell

**Scope of this handover: implementation only. Do not write tests.** The product owner will come back after implementing and a separate session will write the tests. Your last deliverable is a **test guide** (section 12) that the owner brings to that session.

Read first, in this order: `AGENTS.md`, `docs/01` (decisions + approval record), `docs/02`, `docs/03`, `docs/04`, `docs/05` (Phase 2 row), `docs/06` (prototype audit, esp. §3), `docs/08` (Phase 1 report: deviations, deferrals, risks). The original prototype is `prototype/famfin_kenya_budget_tracker_improved_ui_v2.html`; screenshots of every page are in `docs/reference-screenshots/`.

## 0. Gate: do not start coding until this is true

Phase 2 is blocked on approvals that are **not yet recorded** in `docs/01-product-decisions.md` → "Approval record". Check that table. If D05, D07 and the prototype deviations below are not marked approved with a date, **stop and ask the owner**; do not assume. Recommended answer for the owner to give: approve all as proposed.

| Item | Proposed baseline (from docs/01, docs/03) |
| --- | --- |
| **D05** roles | Everyone can view. Owner/Administrator: create/modify/delete any transaction; manage categories and budgets. Contributor: create transactions; modify/delete **own, unlinked** transactions only; read-only for categories/budgets. Viewer: read only. |
| **D07** categories & budgets | Household-owned income/expense categories with defaults. One budget per expense category per month. No automatic rollover. Optional "copy previous month". Dashboard totals are derived from transactions. (80/100 % alerts are Phase 4; do not build them.) |
| **Prototype deviations** (docs/06 §3) | (1) category FK instead of free-text names; (2) fix `.ticon` dark-theme selector leak; (3) fix cash-flow legend and replace fake history with real data; (4) remove hard-coded month/name/avatar/greeting; (5) Nairobi date default; (6) relabel "Available balance" → "Net (income − expenses)"; (7) transaction delete becomes soft delete + audit. |

Owner-confirmed on 2026-11-30 (handover authoring session): `react-router-dom` is an allowed dependency; Phase 3 dashboard items (goals stat, upcoming bills) are shown as honest "later release" states or omitted, never as fake numbers; the Export CSV button is removed until Phase 3. **D05, D07 and the deviation list above are still awaiting explicit approval.**

Record the approvals (date + wording) in `docs/01` before coding. Anything you decide yourself that is not covered here goes in the Phase 2 report (section 12) under "Decisions I made", clearly marked for owner review.

## 1. What Phase 2 delivers

Backend: categories, transactions, budgets, dashboard summary, idempotency for transaction creation, default-category seeding.
Web: the real application shell on top of the Phase 1 API — **including the auth screens that Phase 1 deferred** — plus Dashboard, Transactions and Budgets pages ported from the prototype onto the API.

Explicitly **out of scope** (do not build; Phase 3 and later): goals, debts, bills, linked expenses, reversals, reports page, CSV/JSON export, household management UI, notifications beyond Phase 1, billing/payments/paywall payment flow, email-change, SMS. Never add sample financial data to the app.

## 2. Repo orientation (what already exists — reuse it)

- Monorepo (pnpm): `apps/api` (NestJS 12, **ESM**), `apps/worker`, `apps/web` (Vite + React 19 + TS + TanStack Query), `packages/db` (Prisma schema, migrations, generated client), `packages/config` (env), `packages/contracts` (shared types), `packages/mail`.
- Node ≥ 22.12, pnpm 9. Commit nothing unless the owner asks. Work on a new branch from `phase-1-identity-tenancy`, e.g. `phase-2-transactions-budgets`. **Never reformat the supplied docs** (`AGENTS.md`, `docs/00`–`05`, `prompts/`): they are excluded from Prettier; keep them that way and edit only the tracker row / approval record.
- **API conventions you must follow**
  - ESM: relative imports end in `.js`. Use explicit `@Inject(Token)` on every constructor parameter. DTO classes used in decorated signatures must remain **value imports** (ESLint is configured for this).
  - Global guards already run: throttle → `AuthGuard` → `HouseholdGuard`. Mark routes with `@HouseholdScoped('read'|'write')` and `@Roles(...)` (`apps/api/src/common/decorators.ts`). Tenant, role and entitlement are resolved from the DB per request in `apps/api/src/common/guards.ts`; **never read a household id or role from the body/query/headers/token.** An unmarked authenticated route is only authenticated, not tenant-scoped — don't leave finance routes unmarked.
  - Entitlement (D04): `read` allowed trialing/active/past_due; `write` only trialing/active; expired/canceled get 402 — already enforced by the guard.
  - Resolve the request context with `HouseholdsService.ctx(req)` (or write a small `@Ctx()` param decorator and use it consistently).
  - Errors: throw `ApiError(status, code, message, fieldErrors?)` (`common/errors.ts`). Other tenants' resources are **404**, never 403. Same-tenant but not allowed (e.g. contributor editing someone else's entry) is 403.
  - Time: **never call `new Date()` in services** — inject `CLOCK` (`config/env.token.ts`, `common/clock.ts`). The follow-up tests rely on a fake clock.
  - Audit: `AuditService.record(input, tx?)`; commit audit rows in the same transaction as the change. Metadata must be redacted: **no descriptions, no amounts** — ids, type, category id only.
  - Prisma: `Decimal` columns come back as `Prisma.Decimal` → serialize with `.toFixed(2)`. `@db.Date` columns come back as a `Date` at UTC midnight → serialize with `toISOString().slice(0, 10)` and parse `YYYY-MM-DD` as UTC midnight (do not use local time). Bytes need `Uint8Array`.
  - Unique-violation (`P2002`) → map to 409.
- **Schema workflow:** edit `packages/db/prisma/schema.prisma`, then `pnpm --filter @famfin/db exec prisma migrate dev --create-only --name <name>` (needs `DATABASE_URL`), **append hand-written SQL** (CHECKs, partial indexes, composite FKs) to the generated `migration.sql`, add a ROLLBACK/RECOVERY comment at the end like the Phase 1 migration, then `pnpm db:migrate`/`pnpm --filter @famfin/db exec prisma migrate deploy`. `pnpm db:generate` regenerates the client (gitignored). Finally `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` must report no difference (CI runs it).
- **Local services:** Docker Compose (`pnpm services:up`; Postgres on **5433**, Redis 6379, Mailpit 1025/8025). Export `DATABASE_URL=postgresql://famfin:famfin_dev_only@127.0.0.1:5433/famfin`, `REDIS_URL=redis://127.0.0.1:6379`, `APP_BASE_URL`, `API_BASE_URL`, the three secrets from `.env.example`, `CORS_ORIGINS=http://localhost:5173`. The apps read the process environment, not `.env`. For emails locally: worker with `EMAIL_PROVIDER=smtp-local ENABLE_FAKE_PROVIDERS=true`, read mail at http://localhost:8025.

## 3. Data model (new migration)

All tables: UUID PKs (`gen_random_uuid()`), `household_id NOT NULL`, `timestamptz` audit columns, money `numeric(14,2)`, calendar dates `date`.

**`categories`** — `id`, `household_id`, `name`, `name_key` (normalised: lower-case, trimmed, internal whitespace collapsed), `type` (`income`|`expense`, enum), `archived_at`, `created_at`, `updated_at`. `UNIQUE (household_id, type, name_key)`. `UNIQUE (household_id, id, type)` (target for composite FKs). `name` 1–60 chars.

**`transactions`** — `id`, `household_id`, `category_id`, `type`, `created_by_user_id`, `updated_by_user_id`, `date` (date), `description` (1–200), `method` (`M-Pesa`|`Bank`|`Cash`|`Card`|`Other`), `amount numeric(14,2) CHECK (amount > 0)`, `deleted_at`, `deleted_by_user_id`, `created_at`, `updated_at`. Also nullable `source_type`/`source_id` columns reserved for Phase 3 linked records (leave unused; add a column comment). **Composite FK `(household_id, category_id, type) → categories (household_id, id, type)`** so a transaction can never point at another tenant's category or a category of the wrong type. FK `created_by_user_id → users`. Indexes: `(household_id, date DESC, id)` and `(household_id, category_id, date)` `WHERE deleted_at IS NULL`; `(household_id, type, date)` `WHERE deleted_at IS NULL`.

**`budgets`** — `id`, `household_id`, `category_id`, `category_type` (fixed `'expense'`, CHECK), `period_month date CHECK (extract(day from period_month) = 1)`, `allocated numeric(14,2) CHECK (allocated >= 0)`, `created_by_user_id`, timestamps. `UNIQUE (household_id, category_id, period_month)`. Composite FK `(household_id, category_id, category_type) → categories (household_id, id, type)` (this DB-enforces "budgets only on expense categories, same tenant").

**`idempotency_keys`** (deferred from Phase 1) — `id`, `household_id`, `user_id`, `key`, `operation` (e.g. `transaction.create`), `request_fingerprint` (sha256 of the canonical request body), `resource_id`, `created_at`, `expires_at` (24 h). `UNIQUE (household_id, user_id, operation, key)`.

**Default categories** — seed in the **same transaction as signup** (`AuthService.signup` in `apps/api/src/auth/auth.service.ts`, owner path only) **and** backfill existing households in the migration with idempotent SQL (`INSERT ... ON CONFLICT DO NOTHING` for every household missing them). Use the prototype's lists (`transactionCategories` in the HTML): 15 expense, 8 income. Defaults are ordinary rows (renamable/archivable). Invitees do not seed anything.

## 4. API contract (all under `/api/v1`; camelCase; money = decimal **strings**; dates `YYYY-MM-DD`; UTC ISO timestamps)

Lists return `{ items, page, limit, total }`, `limit` default 25, max 100, deterministic order, unknown query params rejected (whitelist). Add Swagger decorators (`@ApiTags`, `@ApiBearerAuth`, `@ApiProperty` on every DTO field, example values, error responses) for every route.

### Categories
- `GET /categories?type=&includeArchived=` — all roles (`read`). Default hides archived.
- `POST /categories {name, type}` — Owner/Admin (`write`). 409 on duplicate normalised name+type.
- `PATCH /categories/:id {name?, archived?}` — Owner/Admin. **Type is immutable.** No hard delete. Archived categories: cannot be used for new transactions/budgets, still appear in historical data and reports.

### Transactions
- `GET /transactions?type&categoryId&q&from&to&page&limit` — all roles. `from`/`to` inclusive date-only, `from <= to` else 400. `q` is a case-insensitive substring search on `description` **with `%`, `_`, `\` escaped** (use parameterised ILIKE/`contains` — never string-built SQL). Order: `date DESC, created_at DESC, id DESC`. Excludes soft-deleted.
- `POST /transactions` — Owner/Admin/Contributor. **Requires `Idempotency-Key` header** (16–64 chars, `[A-Za-z0-9_-]`; missing → 400). Body `{type, amount, description, categoryId, method, date}`. `amount` regex `^\d{1,12}(\.\d{1,2})?$` **and > 0**. `date` must be a real calendar date (reject `2026-02-30`) between 2000-01-01 and 2100-12-31. `categoryId` must be an active category of the same type in this household (else 422 `invalid_category`). Same key + same body → return the original resource (200, same body); same key + different body → 422 `idempotency_key_reused`. Concurrent duplicates must create exactly one row (rely on the unique index, then read back). Response 201.
- `GET /transactions/:id` — all roles; other tenant or soft-deleted → 404.
- `PATCH /transactions/:id` — Owner/Admin any; Contributor only where `created_by_user_id = caller` (else 403 `forbidden`); Viewer 403. Mutable: `amount, description, categoryId (same type), method, date`. `type` is immutable (422 if a different type is sent). Rows with `source_id` set (Phase 3) are rejected 422 `linked_record` — implement the check now even though nothing sets it yet.
- `DELETE /transactions/:id` — same permission rule; **soft delete** (`deleted_at/by`) + audit; 204; already deleted → 404.
- Response shape: `{id, date, description, type, method, amount, categoryId, categoryName, createdBy: {userId, name}, createdAt, updatedAt, canEdit}` where `canEdit` is a server-computed UI hint (the server stays authoritative).

### Budgets
- `GET /budgets?periodMonth=YYYY-MM-01` — all roles; default = current **Nairobi** month. Returns the list envelope plus `totals: {allocated, spent, remaining}`. Each item: `{id, categoryId, categoryName, periodMonth, allocated, spent, remaining, percentUsed, over}`. `spent` = sum of non-deleted **expense** transactions in that category with `date` inside that calendar month (inclusive first/last day). `percentUsed` is computed on the server with decimal arithmetic (string, one decimal place; allocated = 0 → `"0.0"`). The web does **no** money arithmetic.
- `POST /budgets {categoryId, periodMonth, allocated}` — Owner/Admin. `periodMonth` must be a first-of-month date. 409 if one exists for that category+month; 422 if the category is income or archived.
- `GET /budgets/:id`, `PATCH /budgets/:id {allocated}`, `DELETE /budgets/:id` (hard delete is fine: an allocation has no history; audit it) — Owner/Admin for writes.
- *Optional (D07 "optional copy previous month"):* `POST /budgets/copy {fromMonth, toMonth}` copies allocations that don't already exist in `toMonth`. Skip if time is short and say so in the report.

### Dashboard summary
- `GET /reports/summary?period=month|all` **or** `?from=&to=` (mutually exclusive; default `period=month` = current Nairobi month; `all` = every non-deleted transaction). All roles. Returns `{from, to, income, expenses, net, byCategory: [{categoryId, name, type, total}], monthly: [{month: 'YYYY-MM', income, expenses}]}`. `monthly` is always the **last 6 Nairobi months ending with the current month**, independent of the period. Aggregates are computed in SQL (`SUM(numeric)`) — no JS number math. **There is no balance field** (the product does not claim a cash balance). Full reports/exports are Phase 3; only this endpoint now.

### Cross-cutting
- Dates/months: derive "today" and the current month **from the injected clock in `Africa/Nairobi`** (e.g. `Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' })`); do not hard-code `+03:00`. Put these helpers in one place (e.g. `apps/api/src/common/nairobi.ts`).
- Money: one helper module for parse/validate/format; **no `Number`/`parseFloat` on money anywhere** (API or web).
- Audit actions: `category.create|update|archive`, `transaction.create|update|delete`, `budget.create|update|delete` (redacted metadata as in section 2).
- Role matrix is enforced in the **service/guards**, not the UI. Remember `@Roles` on the route plus the own-entry check in the service.

## 5. Web application

Keep the prototype's look exactly: port its CSS (already in `apps/web/src/styles/prototype.css`) and **keep the class names** (`.card .btn .pill .table .progressrow .track/.fill .modalback/.modal .toast .field .formgrid .notice .transaction .ticon .stats .chart .sidebar .nav .main .topbar .theme-toggle`). Preserve layout, light/dark theme, nav order and the ≤720 px icon-rail behaviour. The only visual changes allowed are the approved deviations.

**Allowed new dependencies** (justify each in the report): `react-router-dom` (auth routes, `/accept-invite?token=` deep link); `react-hook-form` + `zod` (proposed in docs/02) *only if they earn their keep*; optionally `openapi-typescript` (below). Nothing else.

### 5.1 Auth and session (this was deferred from Phase 1)
Screens: Sign up (email, password, full name, household name — or invite token), Verify code (6 digits, resend with a 60 s UI cooldown; remember the server silently ignores over-limit resends, so never promise delivery), Log in (+ new-device code step), Forgot password, Reset password, Accept invitation (reads `?token=`; if signed out → offer sign-up-with-invite or log-in, then call accept), "Trial ended" screen.
- **Access token lives in memory only** (a module/context variable). The refresh token is the HttpOnly cookie. `localStorage` stays **theme only** (the existing `theme.spec.ts` guard must keep passing; don't add storage of any other kind, not even `sessionStorage`).
- Bootstrap on load: `POST /api/v1/auth/refresh`. 401 → signed-out UI. Cookie endpoints (`/auth/refresh`, `/auth/logout`) **must send header `X-Requested-With: famfin`**; the browser adds `Origin` itself (the dev origin `http://localhost:5173` must be in `CORS_ORIGINS`; use the Vite same-origin `/api` proxy).
- **Single-flight refresh lock** (one in-flight refresh promise shared by all callers; cross-tab: use `navigator.locks` or `BroadcastChannel`). This is a known Phase 1 risk: two simultaneous refreshes look like token reuse and the server revokes the whole session. Refresh proactively (~10 min after issue) and retry a request once after a 401.
- On 401 after retry → clear everything and go to login. On `402 subscription_restricted` → show the Trial-ended / read-only messaging (no payment flow yet; honest copy that the owner will be able to subscribe in a later release). `403 email_not_verified` → verify screen. `403 no_active_household` → household picker.
- Household switcher in the top bar (`GET /households`, `POST /households/:id/switch`). **Clear the entire TanStack Query cache on logout and on household switch.** Query keys must include the active household id and all filters.
- Trial banner from `GET /billing/status` (days remaining; hide when `active`).
- Role awareness: from `GET /users/me` + `GET /households` get the active role. Hide/disable create/edit/delete per role and show read-only states, but the server remains the authority; every mutation must handle 403/402 gracefully.

### 5.2 Pages (adapt prototype markup into components; no hard-coded data)
- **Dashboard**: period select keeps "This month / All time" (`/reports/summary?period=`). Stat cards: Income, Expenses, **Net (income − expenses)**. The "Savings goals" stat, "Upcoming bills" card and any other Phase 3 data are **not** shown as fake numbers: render them as clearly labelled "arrives in a later release" empty states or omit them — pick one, apply consistently, and list the choice in the report. Cash-flow chart from `monthly` (income and expense bars, **legend matching the bars**, tooltips/`aria-label` values, no invented history). Budget health from `GET /budgets` (current Nairobi month). Recent transactions: `GET /transactions?limit=5`. Greeting/avatar/household name come from the API (`fullName`, initials, household name); no "Good morning" fixed string unless derived from Nairobi local time.
- **Transactions**: search (debounced), type filter, category filter, from/to dates, server pagination, add/edit/delete (confirm dialog, not `window.confirm`), loading/empty/error+retry states, per-role disabled/read-only, `canEdit` hint. Category select filtered by type; archived categories excluded from the form. Default date = today in Nairobi (not `toISOString()`). Generate a fresh `Idempotency-Key` (UUID) per form submission attempt and reuse it on retry of the *same* submission; disable the submit button while pending. **Remove the "Export CSV" button for now** (Phase 3 delivers safe exports); don't leave a non-functional control.
- **Budgets**: month selector (Nairobi months), allocations list with usage from the server, create/edit/delete for Owner/Admin, read-only for others, totals strip from `totals`. Category choices = active expense categories without a budget that month.
- Categories management: a simple section (modal or panel on Budgets/Transactions) for Owner/Admin: list, add, rename, archive/restore. Keep it small.
- **Other nav items** (Savings goals, Loans & debts, Bills & reminders, Household, Reports, Settings): keep them in the nav (preserve navigation) but route to a single honest "Available in a later release" page; **no fake content, no dead buttons**. Settings may show the personal profile (read-only) and theme; no "Restore sample"/"Clear data" (D09).
- Fix the approved defects: scope the `.ticon` dark rule to dark mode; Nairobi date default; real chart; remove `famfin_demo_v1` / sample-data logic entirely.

### 5.3 Shared, accessible components (`apps/web/src/components`)
`Card, DataTable, Modal (role="dialog", aria-modal, labelled, focus trap, Esc closes, returns focus), ConfirmDialog, Toast (aria-live), ProgressBar (role="progressbar" + values), Pill, FormField (label bound to input, error text linked via `aria-describedby`, `aria-invalid`), EmptyState, ErrorState (message + retry + request id if present), Skeleton/loading`. Visible focus, keyboard-operable everything, nav buttons expose `aria-current`, errors announced, contrast checked in light and dark. Use the existing CSS classes; add minimal new CSS only where a state has no prototype equivalent and write it with the existing variables.

### 5.4 Data layer
`src/api` fetch wrapper (adds bearer token, parses the standard error `{code,message,requestId,fieldErrors?}`, maps `fieldErrors` onto form fields, handles the 401-refresh-retry once). One file per domain (`auth, households, categories, transactions, budgets, reports, billing`). Hooks per domain with TanStack Query; mutations invalidate affected keys (transactions → budgets + summary + categories counts).
**Types:** prefer generating them from the API's OpenAPI document (build script that writes `openapi.json` from `SwaggerModule.createDocument`, `openapi-typescript` into `packages/contracts`, and a CI step that fails on drift — docs/02 requires this). If that proves slow, hand-write the types in `packages/contracts`, and record "generated types still owed" as debt in the report. Money in the web is a **string end to end**; formatting `KES 1,234.50` (no decimals when `.00`, as in the prototype) is done by string manipulation, never `Number`.

## 6. Security / correctness checklist for the implementer (self-review before reporting)
- Every new route has `@HouseholdScoped` and the right `@Roles`; none reads tenant/role from the client.
- Every query includes `household_id` from the resolved context. Cross-tenant `categoryId`/`id` substitution yields 404/422, enforced both in the service and by the composite FKs.
- No float/Number arithmetic on money in API or web; amounts are validated strings; SQL aggregates for sums.
- Dates: Nairobi for "today"/month boundaries, `YYYY-MM-DD` for date-only values, inclusive range filters, no `toISOString()` for local dates.
- Soft-deleted rows excluded from every list, aggregate and budget usage.
- Idempotency: replay returns the same resource; different body with same key → 422; concurrent duplicates create one row.
- Audit rows for every mutation; no descriptions/amounts in audit metadata or logs. Logs contain no financial data or tokens.
- No financial data or tokens in `localStorage`/`sessionStorage`; access token memory-only; refresh single-flight.
- No sample data in the app. A dev-only seed is optional and must refuse `NODE_ENV=production` and require an explicit flag; if you add one, document it.
- Swagger and DTOs match the real behaviour; migrations include rollback notes; `prisma migrate diff` is clean.

## 7. Definition of done
Run these and report exact results (do **not** add tests): `pnpm format:check`, `pnpm lint`, `pnpm build`, `pnpm typecheck`, `pnpm test` (existing unit tests must still pass), and — with the services up and env exported — `pnpm --filter @famfin/api test:integration` and `pnpm --filter @famfin/worker test:integration` (existing Phase 1 suites must still pass; if a Phase 1 test breaks because of a deliberate change such as signup now seeding categories, **report it, don't silently edit the test**). Also run the app yourself (API + worker + web) and walk through the main flows manually in a browser; say honestly what you did and did not exercise.

## 8. Stop conditions
Stop and ask the owner if: approvals in section 0 are missing; a requirement conflicts with an approved decision; you need a dependency not listed here; you find a Phase 1 defect that needs a contract change. Do not start Phase 3. Do not commit unless asked. Do not use production credentials or call real providers.

## 9. Deliverables
1. Code, migrations (with rollback notes) and Swagger for everything above.
2. `docs/09-phase-2-report.md` — what you built, files changed, decisions you made (owner-review list), deviations from this handover, deferrals, risks, commands run with results, what was **not** run.
3. `docs/05-implementation-plan.md` Phase 2 tracker row updated (status "IMPLEMENTED — AWAITING TESTS/GATE REVIEW", no claim of tested).
4. `docs/09-phase-2-test-guide.md` — see section 12.
5. A final chat message summarising 2–4 and linking the files.

## 10. Suggested build order
1. Approvals recorded → branch → migration (categories, transactions, budgets, idempotency, default-category backfill) → `db:generate`.
2. Nairobi + money helpers → categories → transactions (+ idempotency) → budgets → summary. Seed defaults in signup.
3. Swagger/types generation (or hand-written types) → regenerate contracts.
4. Web: API client + auth/session + routing + switcher → shared components → Transactions → Budgets → Dashboard → placeholder pages → fixes (`.ticon`, legend).
5. Manual walkthrough, regression suites, docs.

## 11. Known Phase 1 facts that will bite you
- Refresh: cookie `famfin_rt` (HttpOnly, SameSite=Strict, path `/api/v1/auth`); `POST /auth/refresh` and `/auth/logout` return 403 `csrf_rejected` without `Origin` ∈ `CORS_ORIGINS` **and** `X-Requested-With: famfin`.
- A new browser/device needs the emailed code after a correct password (`status: "otp_required"`). Signing up in a browser registers that browser as a known device. Clearing cookies triggers the step-up again.
- Verify/reset use `challengeId` + `code`; signup/forgot always return 202 with a challenge id (existing and unknown emails look identical).
- Auth routes are throttled per IP (`RATE_LIMIT_AUTH_PER_MINUTE`, default 10) and OTP sends are capped (60 s cooldown, 5/hour per address) — expect 429 or silently-skipped resends during manual testing; raise via env locally.
- Expired trial → 402 on every household route; `GET /billing/status`, `/users/me`, `/households`, switching and session routes still work.
- Invitations: invitee signs up with the token (no household/trial created), verifies, then calls `POST /household/invitations/accept`; they stay on their current household until they switch.

## 12. The test guide you must produce (`docs/09-phase-2-test-guide.md`)
The owner will bring this file to the testing session. It must be self-contained and honest. Include:
1. **How to run it**: exact commands/env to start services, migrate, start API/worker/web, create a first user (including where to read the OTP: Mailpit), and any dev seed.
2. **What changed**: complete list of files/areas touched, new endpoints, new tables/constraints/indexes, new env vars (if any), new dependencies and why.
3. **Behaviour inventory**: for each endpoint and each web page — purpose, roles allowed, inputs/validation rules, expected success output, every error code it can return. Include example requests/responses (curl or HTTP snippets) for the happy path.
4. **Requirement → test matrix**: one row per rule in sections 3–6 and in docs/05's Phase 2 gate (UI→API→DB, persistence across refresh/devices, calculations and filters, own-entry rules, cross-tenant substitution, budget month uniqueness, loading/error/empty states), with the *suggested* test type (unit / API-integration on real Postgres / Playwright E2E / manual-visual) and the exact assertion. Mark which are most likely to be wrong.
5. **Edge cases to hit**: amounts `0`, `0.00`, `0.001`, `1234567890123`, negative, scientific notation; dates `2026-02-30`, month-end/month-start at Nairobi midnight (clock set to 21:00–03:00 UTC), leap day; search strings containing `%`, `_`, quotes, unicode; pagination boundaries; two simultaneous POSTs with one idempotency key; same key different body; contributor editing another member's entry; viewer writes; admin vs owner; removed member with a live token; household switch with stale cache; archived category reuse; budget for income category; duplicate budget race; past_due writes; expired reads; `Idempotency-Key` missing.
6. **Data-integrity queries** (SQL) the tester can run to confirm: no orphan/cross-tenant references, no negative/zero amounts, `period_month` always day 1, soft-deleted rows excluded from sums, sums computed in SQL equal a hand-computed fixture.
7. **UI checklist**: loading/empty/error/retry/validation/confirm/disabled/read-only states per page; keyboard-only run; focus trap and Esc in modals; screen-reader labels; light/dark; 390 px and 1440 px; compare against `docs/reference-screenshots/` and list every intentional difference.
8. **Verification you performed** (commands + results) and **what you did not verify**; known bugs, shortcuts, TODOs, assumptions and decisions needing owner review.
9. A short list of the tests you recommend writing first, in priority order.
