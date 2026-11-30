# Phase 3 handover — goals, debts, bills, reports and exports, household UI

**Scope of this handover: implementation only. Do not write tests.** The owner will come back after implementing and a separate session will write the tests (same arrangement as Phase 2). Your last deliverable is a **test guide** (section 12) the owner brings to that session.

Read first, in this order: `AGENTS.md`, `docs/01` (decisions + approval record), `docs/02`, `docs/03`, `docs/04`, `docs/05` (Phase 3 row), `docs/09-phase-2-handover.md` (conventions this phase continues), `docs/09-phase-2-report.md` (**especially "Verification and repair": it lists the defects the last phase shipped with**). The prototype is `prototype/famfin_kenya_budget_tracker_improved_ui_v2.html`; screenshots of every page are in `docs/reference-screenshots/`.

## 0. Gate: record these before coding

State of the gate: Phase 2 is verified with conditions; the owner's open Phase 2 items (logo glyph, top bar, refresh grace window) are **not yours to change**. **D06 and D09 are approved** (see the approval record in `docs/01`): bill payment and debt repayment create a linked expense, goals are internal allocations and never expenses, corrections are audited and atomic, and there is **no prototype data import** (do not build one).

The items below are _new policy choices this handover proposes_. If they are not recorded as approved in `docs/01` → "Approval record", **stop and ask the owner**. Recommended answer: approve all as proposed.

| ID   | Choice                                                                       | Proposed baseline                                                                                                                                                                                                                                  |
| ---- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P3-1 | Who may record contributions, repayments and bill payments, and reverse them | Owner and Administrator only (matches D05 "no pending explicit grant"). Contributor and Viewer: read-only on goals, debts, bills and their histories. Put the allowed roles in **one constant** so a later grant is a one-line change.             |
| P3-2 | Goal overfunding                                                             | Rejected (`422 exceeds_target`). A goal can only be edited to a target at or above what is saved.                                                                                                                                                  |
| P3-3 | Archive vs delete                                                            | Goals, debts and bills with any history (even reversed) can only be **archived**, never deleted (`409 has_history`). Without history, DELETE is allowed and audited. Nothing cascades.                                                             |
| P3-4 | Reversal semantics                                                           | A reversal marks the entry reversed (never deletes it), restores the goal/debt/bill figure, and **soft-deletes the linked expense** in the same transaction. Reversal is Owner/Administrator only and optionally carries a reason (max 200 chars). |
| P3-5 | Bill payments                                                                | Full bill amount only, one active payment per bill (no partial payments, no recurrence in this phase).                                                                                                                                             |
| P3-6 | Export permissions                                                           | CSV of transactions (filtered): Owner and Administrator. Full household JSON: **Owner only**, and (D04) it must still work when the household is `expired`/`canceled`. Both are audited (counts only).                                             |
| P3-7 | Dates                                                                        | Same rules as Phase 2 (real dates, 2000-01-01 to 2100-12-31, Nairobi "today"); no future-date restriction.                                                                                                                                         |

Record the approvals (date + wording) in `docs/01`. Anything else you decide goes in the Phase 3 report under "Decisions I made", marked for owner review.

## 1. What Phase 3 delivers

Backend: goals + contribution history, debts + repayment history, bills + payment history, linked-expense creation and reversal, overdue calculation, summary "position" figures, CSV and JSON exports, generalised idempotency.
Web: real **Goals, Debts, Bills, Household and Reports** pages replacing the "available in a later release" placeholders, plus the dashboard's **Savings goals** stat and **Upcoming bills** card that Phase 2 omitted.

**Out of scope** (do not build): notifications and reminders (bill due emails, budget alerts: Phase 4), schedulers, recurring bills, partial payments, billing/M-Pesa (Phase 5), copy-previous-month budgets, ownership transfer, household deletion, data-deletion workflow (D10), email/phone change, any prototype data import (D09). **No money ever moves**: FamFin records, it does not pay (AGENTS.md). Never add sample financial data.

## 2. Repo orientation (reuse what exists)

- Monorepo as before: `apps/api` (NestJS 12 ESM), `apps/web` (Vite + React 19), `apps/worker`, `packages/db` (Prisma schema, migrations), `packages/config`, `packages/contracts`, `packages/mail`. Branch `phase-3-goals-debts-bills` already exists, off the committed Phase 2. Commit nothing unless asked. **Never reformat the supplied docs** (they are excluded from Prettier).
- **API conventions (all still apply, see the Phase 2 handover section 2):** ESM `.js` import specifiers; explicit `@Inject(Token)`; DTO classes as value imports; `@HouseholdScoped('read'|'write')` + `@Roles(...)` on every route and tenant/role/entitlement resolved by the guards from the DB; resolve context with `HouseholdsService.ctx(req)`; `ApiError(status, code, message, fieldErrors?)`; **other tenants' records are 404, never 403**; inject `CLOCK`, never `new Date()`; audit with `AuditService.record(input, tx)` in the same transaction with **ids/counts only (no names, descriptions or amounts)**.
- **Reuse, don't copy:** `apps/api/src/finance/values.ts` (`money()`, `calendarDate()` take a `field` name so errors carry `fieldErrors`; `nairobiToday()`, `monthOf()`, `nextMonth()`), `FinanceService.lockedCategory()` (the `FOR SHARE` category check inside a transaction), `publicCategory`/`serializeTransaction` patterns, `responses.ts` (Swagger response DTOs), and the `Errors()` decorator helper in `finance.controller.ts`. **Extract before use:** the idempotency logic inside `FinanceService.createTransaction` (fingerprint, replay, expiry purge, unique-violation fallback) into a shared helper (e.g. `common/idempotency.service.ts`) parameterised by `operation` and a "load resource by id" callback; Phase 2 behaviour must not change. Move `Errors()` to `common/swagger.ts`.
- **Do not grow the monoliths.** `finance.service.ts` is 650 lines and `apps/web/src/pages.tsx` 940. Create `apps/api/src/{goals,debts,bills,reports}/` (service, controller, dto, responses) and `apps/web/src/pages/{Goals,Debts,Bills,Household,Reports}.tsx` (move existing pages there only if it is mechanical; do not refactor behaviour).
- **Access levels:** `@HouseholdScoped` takes `'read'|'write'` (`common/decorators.ts`, `entitlement/entitlement.ts`: `AccessKind`, `allows()`). Add a third kind `'export'` that is allowed in **every** subscription state (D04: authorised export stays available when expired). Use it only on the Owner JSON export.
- **Schema workflow** (as Phase 2): edit `packages/db/prisma/schema.prisma`; `prisma migrate dev --create-only --name <name>`; append hand-written SQL; ROLLBACK/RECOVERY comment; `pnpm db:generate`; `pnpm db:deploy`. **Lessons that cost a defect last phase:** (1) write referential actions explicitly in the hand-written SQL (`ON DELETE RESTRICT ON UPDATE CASCADE` for required FKs, `ON DELETE SET NULL ON UPDATE CASCADE` for optional audit columns) and use `@default(now()) @updatedAt` in the schema where the SQL sets `DEFAULT now()`; (2) `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` must print "No difference detected" on **both** the dev DB and a freshly migrated empty DB; (3) never compute a value in JavaScript that a DB CHECK re-derives in SQL (JS and PostgreSQL `lower()` disagree on Unicode, which produced a 500).
- **Prisma details:** `Decimal` → `.toFixed(2)`; `@db.Date` → `toISOString().slice(0,10)` and parse `YYYY-MM-DD` as UTC midnight; `$queryRaw` needs `::uuid` casts; interactive `$transaction` for anything multi-statement.
- **Web conventions:** access token memory-only; `localStorage` stays **theme only** (a guard test checks this; `sessionStorage` too); money is a **string** end to end, never `Number`/`parseFloat` (existing pages use `BigInt` cents for chart ratios only); query keys include the active household id and all filters; **never `qc.clear()` for a household switch** (it detaches the observed `me` query; use `removeQueries` with a predicate, as `App.tsx` now does); auth routes bypass refresh; strict TS with `noUncheckedIndexedAccess` (array reads may be `undefined`). Reuse `components/ui.tsx` (`Card, Pill, EmptyState, ErrorState, Skeleton, ProgressBar, FormField(id, errorId), Modal, ConfirmDialog, Toast, kes()`), `fieldErrorsOf()`, and the prototype CSS classes. **Keep the prototype look**; only approved deviations.
- **Local run:** `pnpm services:up` (Postgres :5433, Redis, Mailpit), export the env from `docs/09-phase-2-test-guide.md` section 1, `pnpm build`, `pnpm db:deploy`. `pnpm exec playwright test` starts the stack itself. Windows: stop leftover `node` processes by PID after verifying their command line.

## 3. Data model (new migration; all `household_id NOT NULL`, UUID PKs, `timestamptz`, `numeric(14,2)` money, `date` for calendar fields)

Tenant consistency everywhere: **composite FKs `(household_id, x_id)` to the parent's `(household_id, id)`**, so a child can never point at another household's parent. This needs `UNIQUE (household_id, id)` on `goals`, `debts`, `bills`, and **add `UNIQUE (household_id, id)` to `transactions`** in this migration.

**`goals`**: `id`, `household_id`, `created_by_user_id`, `name` (1-100), `target` `CHECK > 0`, `target_date` date null, `opening_saved` `CHECK >= 0` (amount already saved when the goal was created; not a transaction), `saved` (transactionally maintained cache = `opening_saved` + sum of active contributions) `CHECK saved >= 0 AND saved <= target`, `archived_at`, timestamps.
**`goal_contributions`**: `id`, `household_id`, `goal_id`, `actor_user_id`, `amount > 0`, `date`, `reversed_at`, `reversed_by_user_id`, `reversal_reason` (<= 200), `created_at`. Composite FK to `goals`.

**`debts`**: `id`, `household_id`, `created_by_user_id`, `name` (1-100), `original > 0`, `opening_balance` `CHECK >= 0 AND <= original` (outstanding when recorded; the prototype lets it differ from `original`), `balance` (cache = `opening_balance` - sum of active repayments) `CHECK balance >= 0 AND balance <= opening_balance`, `monthly_payment >= 0`, `due_date` date, `archived_at`, timestamps.
**`debt_repayments`**: `id`, `household_id`, `debt_id`, `actor_user_id`, `amount > 0`, `date`, `method` (same five values as transactions), `transaction_id NOT NULL UNIQUE` (the linked expense), reversal columns as above. Composite FKs to `debts` and to `transactions (household_id, id)`.

**`bills`**: `id`, `household_id`, `created_by_user_id`, `name` (1-100), `category_id` + `category_type` fixed `'expense'` (same composite FK trick as budgets, so only expense categories of this household), `amount > 0`, `due_date` NOT NULL, `archived_at`, timestamps. **No stored status**: it is derived (below).
**`bill_payments`**: `id`, `household_id`, `bill_id`, `actor_user_id`, `amount > 0` (snapshot of the bill amount), `paid_date`, `method`, `transaction_id NOT NULL UNIQUE`, reversal columns. **`UNIQUE (bill_id) WHERE reversed_at IS NULL`** (one active settlement). Composite FKs to `bills` and `transactions`.

**`transactions`**: reuse the reserved `source_type` / `source_id`. Add `CHECK ((source_type IS NULL) = (source_id IS NULL))` and `CHECK (source_type IN ('bill_payment','debt_repayment'))`. A linked expense is an ordinary expense row (it counts in budgets, the summary and cash flow, exactly once) whose `source_id` is the payment/repayment id.

Idempotency: reuse `idempotency_keys` (operations `goal.contribute`, `goal.reverse`, `debt.repay`, `debt.reverse`, `bill.pay`, `bill.reverse`); `resource_id` is the entry id. No new table.

## 4. API contract (all under `/api/v1`; camelCase; money = decimal **strings**; dates `YYYY-MM-DD`)

Lists: `{items, page, limit, total}` (limit default 25, max 100, deterministic order, unknown query params rejected). **Every mutation that changes a figure requires `Idempotency-Key`** (16-64 `[A-Za-z0-9_-]`; missing = 400; same key + same body replays the original with 200; same key + different body = 422 `idempotency_key_reused`). Swagger: response DTOs for every route, typed errors, the header documented as required (copy the Phase 2 pattern). Roles per P3-1; reads for everyone.

**The atomic recipe for every mutation** (`contribute`, `repay`, `pay`, and each `reverse`), inside one interactive transaction: (1) `SELECT ... FOR UPDATE` the parent row (goal/debt/bill) filtered by `household_id` (not found = 404); (2) check archived (422 `archived`), amounts and rules; (3) for repay/pay, `lockedCategory()` the expense category (422 `invalid_category`); (4) insert the entry (and, for repay/pay, the linked expense with `source_type/source_id`); (5) **recompute the cache from history in SQL** (`opening + SUM(active entries)`) and write it, so the cache can never drift from the entries; (6) the idempotency row; (7) the audit row. For reversals, claim the entry with a conditional update (`WHERE reversed_at IS NULL`, count must be 1, else 409 `already_reversed`), soft-delete the linked expense conditionally (`WHERE deleted_at IS NULL`), then steps 5-7.

### Goals

- `GET /goals?includeArchived=` → items + `totals: {saved, target}` (non-archived). Item: `{id, name, target, targetDate, openingSaved, saved, remaining, percentSaved (1 dp string), archived, createdAt}`.
- `POST /goals {name, target, targetDate?, alreadySaved?}` (Owner/Admin) → 201. `alreadySaved` becomes `opening_saved` and must be `<= target`.
- `GET /goals/:id`; `PATCH /goals/:id {name?, target?, targetDate? (null clears), archived?}` (target below `saved` = 422 `target_below_saved`); `DELETE /goals/:id` (204 only without history; else 409 `has_history`).
- `POST /goals/:id/contribute {amount, date?}` + key → 201 contribution `{id, goalId, amount, date, actor:{userId,name}, reversed, reversedAt, reversalReason, createdAt}`; 422 `exceeds_target`, `archived`. **No transaction is created.**
- `GET /goals/:id/contributions` (newest first, reversed ones included and flagged); `POST /goals/:id/contributions/:entryId/reverse {reason?}` + key → 200; 404 for another goal's entry.

### Debts

- `GET /debts?includeArchived=` → items + `totals: {outstanding}` (non-archived). Item: `{id, name, original, openingBalance, balance, paid (opening - balance), monthlyPayment, dueDate, status: 'active'|'paid_off', archived, createdAt}`.
- `POST /debts {name, original, balance?, monthlyPayment, dueDate}` (`balance` defaults to `original`, must be `<= original`); `PATCH /debts/:id {name?, monthlyPayment?, dueDate?, archived?, original?, balance?}` where `original`/`balance` (the opening figures) are only editable while the debt has **no repayment rows at all** (else 422 `has_history`); the current `balance` is **never** directly writable. `DELETE` as P3-3.
- `POST /debts/:id/repay {amount, date?, categoryId, method}` + key → 201 repayment `{id, debtId, amount, date, method, transactionId, categoryName, actor, reversed..., createdAt}`. Creates the linked expense (category = `categoryId`, description e.g. `Repayment: <debt name>`, same date/method/amount). 422 `exceeds_balance` (balance can never go negative), `archived`, `invalid_category`.
- `GET /debts/:id/repayments`; `POST /debts/:id/repayments/:entryId/reverse {reason?}` + key.

### Bills

- `GET /bills?status=upcoming|overdue|paid&from=&to=&includeArchived=&page=&limit=` (`from`/`to` filter `dueDate`, inclusive; order: unpaid by due date asc, then paid by paid date desc). Item: `{id, name, categoryId, categoryName, amount, dueDate, status, paidDate, paymentId, archived, createdAt}`.
- **Status (derived, Nairobi):** an active payment exists → `paid`; else `dueDate < nairobiToday(clock)` → `overdue`; else `upcoming` (due today is upcoming). Compute it in one shared function used by lists, detail and the dashboard.
- `POST /bills {name, categoryId, amount, dueDate}`; `PATCH /bills/:id {name?, categoryId?, amount?, dueDate?, archived?}` (a paid bill: only `name` and `archived`; change the rest by reversing the payment first, 422 `paid_bill`); `DELETE` as P3-3.
- `PATCH /bills/:id/pay {method, paidDate?}` + key → 200 `{bill, payment}`; creates the linked expense in the bill's category for the bill amount. 409 `already_paid`; 422 `archived`, `invalid_category` (archived bill category: ask to edit the bill).
- `POST /bills/:id/reverse-payment {reason?}` + key → 200 bill (409 `not_paid`); `GET /bills/:id/payments` (history, reversed flagged).

### Transactions (additive change)

Items gain `linked: boolean` and `source: {type: 'bill_payment'|'debt_repayment', id} | null`. Linked rows stay non-editable and non-deletable through `/transactions` (the Phase 2 `linked_record` 422 guard already does this; confirm it, and that `canEdit` is false).

### Reports

- `GET /reports/summary`: unchanged plus an **additive** `position: {goalsSaved, goalsTarget, debtOutstanding, billsUnpaidTotal, billsOverdueCount}` (non-archived, derived from the same sources). These are _position_ figures, **never added into income/expenses/net** (D06: goal savings are separate from cash flow).
- `GET /reports/export.csv?from&to&type&categoryId&q` (Owner/Admin, `read`): the **same filters and validation as `GET /transactions`**, but **all matching rows**, not a page. Columns: `Date, Description, Type, Category, Method, Amount, Source, Created by`. Stream in keyset batches (order `date desc, created_at desc, id desc`, e.g. 1000 rows) so memory stays flat. Headers: `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="famfin-transactions-<Nairobi date>.csv"`, `Cache-Control: no-store`. **CSV safety** in one pure module (`reports/csv.ts`): RFC 4180 quoting (quote fields containing `,` `"` CR LF or leading/trailing space; double the quotes; CRLF line ends) and **formula-injection protection**: any text cell starting with `=`, `+`, `-`, `@`, TAB or CR is prefixed with `'`. Apply it to every text column (description, category, creator name, ...); amounts are plain `1234.50`. Audit `report.export` (format, filters present, row count; no content).
- `GET /reports/export.json` (**Owner only**, `export` access level): the full household dataset `{schemaVersion: 1, generatedAt, household: {id, name, currency}, members[], categories[], transactions[] (include soft-deleted, flagged with deletedAt), budgets[], goals[] (each with contributions), debts[] (each with repayments), bills[] (each with payments)}`. Everything scoped by the active household; streamed in sections; `attachment` filename; `no-store`; audited with counts. It must work when the subscription is expired/canceled.
- Errors in an export before the first byte use the normal error shape; after streaming starts, abort the response (do not append an error into the file).

### Household (UI only; the API exists since Phase 1)

No new endpoints. If the UI needs something that is missing, stop and ask.

## 5. Web application

### 5.1 Pages (adapt the prototype markup/classes; honest copy; no dead controls)

- **Goals**: prototype cards (name, target date, percent pill, `saved of target`, progress bar, "to go", **Add savings**). Owner/Admin: Create goal (name, target, already saved, target date), Edit, Archive/Restore, History (contributions list with Reverse + reason via a confirm dialog), contribute modal. Others: read-only cards with history viewable. Goals toolbar shows archived toggle.
- **Debts**: prototype table (provider, original, balance, monthly payment, due date, action). Add loan, Edit, Record repayment (modal: amount, date, expense category preselected to the household category named "Debt repayment" if it exists and is active, else required choice, method) with a plain sentence that it **adds an expense to Transactions and does not send money**; paid-off pill at zero balance; History with Reverse. Never compute the new balance in the browser: show the server balance after the response.
- **Bills**: prototype table with status pills (upcoming amber, overdue red, paid green), status filter, Add bill (name, expense category, amount, due date), Edit, Archive, **Mark paid** (modal: method, paid date; states that an expense is recorded and no payment is sent), Reverse payment (confirm + optional reason), payment history. The "paid" pill and action column must come from the server status, not from local state.
- **Household** (replaces the prototype's simulated "demo mode" notice): members table (name, relationship, role, monthly contribution, joined; emails visible only to Owner/Admin, which the API already enforces), Owner/Admin can invite (email, role among administrator/contributor/viewer, relationship), edit role/relationship/contribution, remove a member (confirm; the owner row has no actions), see and revoke pending invitations, rename the household. Others see the read-only list. Surface API errors (`already_member`, `owner_protected`, `cannot_change_own_role`, 402/403) as readable messages. No "leave household" or ownership transfer.
- **Reports**: prototype layout: stat cards (all-time income, expenses, net, **outstanding debt**), spending by category (shares via the same BigInt ratio technique as the dashboard chart), a "financial snapshot" panel from `position` (cash flow net, savings goals, debt outstanding, scheduled/overdue bills). Date-range controls reuse the summary `from/to`. **Export CSV** (Owner/Admin) and **Download full export (JSON)** (Owner) buttons, hidden for roles that cannot use them. Because the access token is memory-only, downloads are `fetch` with the Authorization header, then a Blob + temporary `<a download>`; show a pending state and a readable error.
- **Dashboard**: restore the 4th stat card **"Savings goals" (total saved towards goals, from `position.goalsSaved`)** and the **"Upcoming bills"** card (next four unpaid bills by due date, from the bills API, with overdue marked). Both are separate from the income/expense/net cards. The nav keeps its order; only Settings stays as is.
- States everywhere: loading, empty (honest text), error with retry, validation (server `fieldErrors` next to fields via `fieldErrorsOf`, `aria-invalid`/`aria-describedby` as in Phase 2), disabled-while-pending, confirm dialogs for destructive/reversal actions (extend `ConfirmDialog` with a description and optional reason field), read-only role states.
- Idempotency keys: one `crypto.randomUUID()` per opened modal, reused on retry of the same submission, new key for a new modal.
- Invalidate on every mutation: `transactions`, `budgets`, `summary`, `goals`, `debts`, `bills` (extend `invalidateFinance`). Switching household must still clear every cached finance query.
- Types: handwritten per domain in `src/api` (OpenAPI generation is still owed and out of scope).
- Confirm and report that **no financial `localStorage`** exists (it should already be none; `famfin_theme` is the only allowed key).

## 6. Self-review checklist before you report

- Every new route has `@HouseholdScoped` and the right `@Roles`; none reads a tenant or role from the client; other tenants' ids are 404 and foreign categories are 422.
- Every parent row is locked `FOR UPDATE` and cache values are recomputed from history in SQL inside the same transaction; DB CHECKs backstop negative balances, overfunding and bad amounts.
- A repayment or payment creates **exactly one** linked expense, a reversal soft-deletes **exactly that one**, goals never create a transaction, and linked expenses cannot be edited or deleted through `/transactions`.
- Idempotency on all six operations; replays return the original entry; simultaneous duplicates cannot double-charge, overshoot a balance, or pay a bill twice.
- No money arithmetic with JS numbers in API or web; all sums in SQL or `Prisma.Decimal`; no floats in exports.
- Overdue uses the Nairobi date from the injected clock everywhere (lists, detail, dashboard, `position`).
- Exports: same filters as the list, all rows, tenant-scoped, safe CSV, correct roles and entitlement behaviour, audited without content, no sensitive headers or tokens.
- Audit rows for every mutation, redacted (ids/counts only). Swagger response schemas for every new route. Migrations have rollback notes; `migrate diff` is clean on a dev DB **and** a fresh DB.
- UI: prototype classes and look preserved; no placeholder left for Goals/Debts/Bills/Household/Reports; role-aware controls; no `window.confirm/prompt/alert`; no `qc.clear()`; one `h1` per page.

## 7. Definition of done

Run and report exact results (do **not** add tests): `pnpm format:check`, `pnpm lint`, `pnpm build`, `pnpm typecheck`, `pnpm typecheck:e2e`, `pnpm test`, `pnpm --filter @famfin/api test:integration`, `pnpm --filter @famfin/worker test:integration`, `pnpm exec playwright test`, the migration checks above, and `pnpm audit --audit-level high`. **All existing suites must still pass** (Phase 2 left: 103 API integration, 20 API unit tests, 9 worker integration, 8 browser E2E, plus the small unit suites). If a deliberate change breaks one, **report it; do not edit the test silently**. Also walk the new screens yourself in a browser (API + worker + web running) and say honestly what you did and did not exercise.

## 8. Stop conditions

Stop and ask the owner if: section 0 approvals are missing; a requirement conflicts with an approved decision; you need a dependency not already in the repo; a Phase 1/2 defect needs a contract change; or you would have to change the Phase 2 owner-pending items. Do not start Phase 4. Do not commit unless asked. No live providers, no real payments.

## 9. Deliverables

1. Code, migration(s) with rollback notes, and Swagger for everything above.
2. `docs/11-phase-3-report.md`: what you built, files changed, **decisions you made** (owner-review list), deviations, deferrals, risks, commands run with results, what was **not** run.
3. `docs/05-implementation-plan.md` Phase 3 row updated ("IMPLEMENTED, AWAITING TESTS/GATE REVIEW", no claim of tested).
4. `docs/11-phase-3-test-guide.md` (section 12).
5. A final chat message summarising 2-4 and linking the files.

## 10. Suggested build order

1. Approvals recorded; extract the idempotency helper and `Errors()` (no behaviour change; re-run existing suites).
2. Migration (tables, composite FKs, CHECKs, partial unique index, transaction CHECKs and `UNIQUE (household_id, id)`); `db:generate`; drift checks.
3. Bills (status function first), debts, goals (each with its history and reversal); linked-expense creation/reversal; transactions `linked`/`source`.
4. Summary `position`; CSV module and endpoint; JSON export and the `'export'` access level.
5. Web: API clients, shared dialogs, Goals, Debts, Bills, Household, Reports, dashboard additions; extend invalidation.
6. Manual walkthrough, existing suites, docs.

## 11. Facts from Phase 2 verification that will bite you

- The default category list contains **"Debt repayment"** but defaults are ordinary, renamable, archivable rows: never look a category up by name on the server; the client sends `categoryId`.
- The Phase 2 transaction guard already rejects PATCH/DELETE of rows with `source_id` (422 `linked_record`) and sets `canEdit: false`.
- `@Roles` on the route plus a service-level check; guards run before validation pipes, so a viewer gets 403 before a 400.
- Fake-clock tests rely on `CLOCK`; any `new Date()` in a service will make the later tests flaky.
- A household switch must keep the `me` query observed (see `App.tsx`); `qc.clear()` shows the previous household's role.
- Vite's first load re-optimises dependencies; E2E has a global warm-up. Browser-visible errors fail E2E tests (an unhandled promise rejection counts).
- If your shell tool mangles quotes in heredocs, write files with a file-writing tool and run small scripts instead of inline patches.

## 12. The test guide you must produce (`docs/11-phase-3-test-guide.md`)

Self-contained and honest, so the owner can bring it to the testing session. Include:

1. **How to run it**: exact commands/env (services, migrate, build, API/worker/web or `playwright test`, where to read emails).
2. **What changed**: files and areas touched, new tables/constraints/indexes, new endpoints and the additive changes to existing ones, new dependencies and why.
3. **Behaviour inventory**: per endpoint and per page: purpose, roles, inputs/validation, success output, every error code, with happy-path request/response examples (including the linked expense that appears after a repayment or bill payment).
4. **Requirement to test matrix**: one row per rule in sections 0, 3, 4, 6 and the docs/05 Phase 3 gate (concurrent and duplicate operations, no double count, no negative balance, linked corrections, report totals consistent, CSV safety, full-dataset export, no financial localStorage) with the suggested test type (unit, API integration on real PostgreSQL, Playwright, manual) and the exact assertion; mark the most likely to be wrong.
5. **Edge cases to hit**: repay exactly the balance / one cent over / zero / twice simultaneously with one key and with two keys; contribute to exactly the target / one cent over; reverse twice, reverse concurrently, reverse then repay again; pay a bill twice simultaneously; pay an overdue bill; bill due today at 20:59 and 21:00 UTC; archived category on a bill; archived bill/goal/debt; delete with and without history; role matrix per endpoint; other-household ids; removed member's live token; past_due writes; expired reads, and the JSON export while expired; CSV payloads beginning with `=`, `+`, `-`, `@`, TAB, CR, containing commas, quotes, newlines, Unicode, and a 200-char description; export with filters vs the list's row count and total; exports as each role; empty household export.
6. **Data-integrity SQL**: goal `saved = opening_saved + sum(active contributions)`; debt `balance = opening_balance - sum(active repayments)`; every active repayment/payment has exactly one non-deleted linked expense and every reversed one has a deleted one; no transaction with `source_id` lacks its entry; at most one active payment per bill; no negative balances or `saved > target`; no cross-tenant references; summary income/expenses equal SQL sums and `position` figures equal their source sums.
7. **UI checklist**: loading/empty/error/retry/validation/confirm/disabled/read-only states on each new page; keyboard-only run; modal focus trap/Esc/return focus; labels and error announcements; light/dark; 390 px and 1440 px against `docs/reference-screenshots/`, listing every intentional difference.
8. **Verification you performed** (commands and results), **what you did not verify**, known bugs, shortcuts, assumptions, and decisions needing owner review.
9. A short list of the tests you recommend writing first, in priority order.
