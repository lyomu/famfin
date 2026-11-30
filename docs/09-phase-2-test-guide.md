# Phase 2 test and verification handover

**Status:** implementation is unverified. The owner explicitly asked the implementer not to run tests or checks. This guide is for a separate testing session. Start by treating compile, migration and browser behavior as unknown. Work only on Phase 2; do not begin Phase 3 or use live credentials.

## 1. Start a local environment

Use Node ≥22.12, pnpm 9 and Docker. In PowerShell, from the repository root:

```powershell
pnpm install --frozen-lockfile
pnpm services:up
$env:NODE_ENV='development'
$env:DATABASE_URL='postgresql://famfin:famfin_dev_only@127.0.0.1:5433/famfin'
$env:REDIS_URL='redis://127.0.0.1:6379'
$env:APP_BASE_URL='http://localhost:5173'
$env:API_BASE_URL='http://localhost:3000'
$env:CORS_ORIGINS='http://localhost:5173'
$env:JWT_ACCESS_SECRET='dev-only-jwt-access-secret-replace-me-0001'
$env:REFRESH_TOKEN_PEPPER='dev-only-refresh-token-pepper-replace-me-0002'
$env:OTP_HMAC_SECRET='dev-only-otp-hmac-secret-replace-me-000003'
$env:EMAIL_PROVIDER='smtp-local'
$env:ENABLE_FAKE_PROVIDERS='true'
$env:SMTP_HOST='127.0.0.1'
$env:SMTP_PORT='1025'
$env:EMAIL_FROM_ADDRESS='notifications@famfin.app'
$env:SWAGGER_ENABLED='true'
pnpm db:generate
pnpm db:deploy
pnpm build
```

Set the same environment in **each** API/worker terminal (or load it from a local `.env` with a trusted shell helper; the apps do not load `.env` themselves). Then start separate terminals: `node apps/api/dist/main.js`, `node apps/worker/dist/main.js`, `pnpm dev:web`. Open `http://localhost:5173`; create an owner using Sign up. Open Mailpit at `http://localhost:8025`, read the 6-digit code and verify. No financial seed is provided or required. A new household should have 23 default categories and zero transactions/budgets. Do not use production accounts or data.

## 2. Changes to inspect

Full file list and decisions: `docs/09-phase-2-report.md`. New tables: `categories`, `transactions`, `budgets`, `idempotency_keys`; enum `CategoryType`. Check composite `(household_id,category_id,type)` category FK for transactions and expense-only composite FK for budgets, unique normalized category name/type, unique budget month, positive transaction amount, nonnegative allocation, first-of-month period, partial nondeleted transaction indexes and default-category backfill. No new environment variables. `react-router-dom` is the only new dependency (routing and invitation links). Web API types are handwritten; OpenAPI generated type drift is still owed.

## 3. Endpoint behavior inventory

All paths below have `/api/v1` prefix, bearer authentication and active membership except auth/household switching already covered by Phase 1. `read`: trialing/active/past_due. `write`: trialing/active. Common errors: 401 `unauthenticated`, 403 `no_active_household`/`not_a_member`/`forbidden`, 402 `subscription_restricted`, 400 `validation_failed`, 404 `not_found`. 400 covers unknown DTO/query fields. Other-tenant record ids must return 404; a foreign category for a new finance record returns 422 `invalid_category`. All money fields are decimal strings and dates are `YYYY-MM-DD`.

| Endpoint | Roles | Input and success | Additional errors to assert |
|---|---|---|---|
| `GET /categories` | all | `type?`, `includeArchived=true|false`; `{items,page,limit,total}` | 400 bad query |
| `POST /categories` | owner/admin | `{name:1–60,type:income|expense}` → 201 category | 409 normalized duplicate |
| `PATCH /categories/:id` | owner/admin | `{name?,archived?}` → 200 category; type immutable | 404, 409, 400 unknown/type |
| `GET /transactions` | all | `type,categoryId,q,from,to,page,limit`; nondeleted, date desc/created desc/id desc; envelope | 400 invalid date/range/pagination |
| `POST /transactions` | owner/admin/contributor | `Idempotency-Key: 16–64 [A-Za-z0-9_-]`; `{type,amount,description,categoryId,method,date}` → 201 item; replay → 200 same item | 400 missing/bad key or amount/date, 422 `invalid_category`/`idempotency_key_reused` |
| `GET /transactions/:id` | all | 200 item with category/name/creator/canEdit | 404 deleted or foreign |
| `PATCH /transactions/:id` | owner/admin/own contributor | Mutable amount/description/categoryId/method/date → 200 item | 403 other contributor, 422 `immutable_type`/`linked_record`/`invalid_category` |
| `DELETE /transactions/:id` | owner/admin/own contributor | 204; soft delete + audit | 403 other contributor, 404 deleted/foreign, 422 linked |
| `GET /budgets?periodMonth=YYYY-MM-01` | all | Defaults to Nairobi month; envelope plus totals; items include allocated/spent/remaining/percentUsed/over | 400 invalid month |
| `POST /budgets` | owner/admin | `{categoryId,periodMonth,allocated}` → 201 item | 409 duplicate month, 422 income/archived/foreign category |
| `GET /budgets/:id` | all | 200 item including expense usage | 404 foreign |
| `PATCH /budgets/:id` | owner/admin | `{allocated}` → 200 item | 404 foreign, 400 bad amount |
| `DELETE /budgets/:id` | owner/admin | 204; audited hard delete | 404 foreign |
| `GET /reports/summary` | all | `period=month|all` or `from` + `to`; income/expenses/net/byCategory/monthly[6] | 400 mixed/partial/invalid range |

Example after creating an owner and taking `TOKEN` from an authenticated browser request (use a disposable local account):

```http
GET /api/v1/categories?type=expense HTTP/1.1
Authorization: Bearer <access-token>

POST /api/v1/transactions HTTP/1.1
Authorization: Bearer <access-token>
Content-Type: application/json
Idempotency-Key: example-key-00000001

{"type":"expense","amount":"1250.00","description":"Groceries","categoryId":"<active expense category UUID>","method":"M-Pesa","date":"2026-11-30"}
```

Expected transaction body includes `amount:"1250.00"`, `categoryName`, `createdBy`, `canEdit:true` for its creator. `GET /reports/summary?period=month` should show `expenses:"1250.00"` for the same month. `POST /budgets` with that category, `periodMonth:"2026-11-01"`, `allocated:"2000.00"` should yield `spent:"1250.00"`, `remaining:"750.00"`, `percentUsed:"62.5"`. Repeat the transaction POST with the same key/body: status 200 and same id; change the body under that key: 422.

## 4. Requirement to test matrix

`★` means especially likely to reveal a defect. Use real PostgreSQL for API integration tests, a fake injected `CLOCK` for date boundaries, and browser E2E for UI state. The owner requested that tests be written in this next session, not by the implementer.

| Rule | Suggested test | Exact assertion |
|---|---|---|
| Signup defaults/backfill | DB integration | New owner and migrated old household each have exactly 15 expense + 8 income categories; invitee does not seed. |
| Category normalization/uniqueness | DB integration | Case/outer and repeated internal spaces conflict within household/type; other household and other type may reuse name. |
| Category archival | API integration | Archived excluded by default, shown when requested, cannot be used for new entries/budgets, historical references remain. |
| Composite tenant/type FK ★ | DB integration | Direct insert of foreign or wrong-type category fails for transaction and budget. |
| Amount/date constraints ★ | Unit + DB integration | Invalid decimal strings, zero transaction, negative allocation, impossible dates and non-first budget month rejected; DB CHECKs reject bypass. |
| Idempotency/concurrency ★ | API integration | Same key/body yields same id; changed body 422; simultaneous posts create exactly one row/audit. |
| Transaction search literals ★ | API integration | `%`, `_`, backslash, quotes and Unicode match literal substrings only; no wildcard expansion/injection. |
| Filters/order/page | API integration | Inclusive dates, type/category/search combinations, deterministic tie ordering, page 1/last/overrun, limit 100 accepted/101 rejected. |
| RBAC/own-entry ★ | API integration | Viewer cannot mutate; contributor creates and edits/deletes own unlinked, gets 403 for another member's; owner/admin can edit any. |
| Linked guard | API integration | Row with `source_id` set cannot be patched/deleted directly (422). |
| Soft delete | API integration | Deleted row 404 on read and absent from lists, budget usage, summary; audit row redacted. |
| Tenant isolation ★ | API integration | Foreign record id 404, foreign category 422; removed member with still-live token cannot read/write. |
| Entitlement | API integration | Past_due reads but writes 402; expired/canceled finance reads 402; auth/status/switch remain available. |
| Budget uniqueness/race ★ | DB integration | Same category/month second and simultaneous create yield one allocation/409; income and archived category 422. |
| Budget math ★ | Unit + API integration | Expense only, nondeleted, matching category and Nairobi month; percent and remaining exact decimal strings, zero allocation gives `0.0`. |
| Summary math ★ | API integration | SQL sums equal fixture for month/all/custom range; net=income−expenses; monthly always last six Nairobi months, independent of period. |
| Clock boundaries ★ | Unit + API integration | At 20:59/21:00 UTC month boundary, Nairobi current month switches correctly; leap day accepted. |
| UI→API→DB/persistence ★ | Playwright E2E | Create transaction/budget, refresh browser and sign into second device: same rows and derived totals appear; no financial localStorage. |
| Household switch/cache ★ | Playwright E2E | Switching changes every finance list/summary; no stale prior-household row is visible. |
| Auth/refresh | Playwright E2E | Signup→Mailpit OTP→dashboard, new-device code, refresh rotation in two tabs, logout cache cleared, reset flow. |
| Loading/error/empty/read-only | Playwright E2E | Each page shows genuine loading, empty and retry states; role controls absent/disabled, API 403/402 announced. |
| Visual parity/accessibility | Manual visual + keyboard | Compare 390/1440 px light/dark screenshots; nav rail, focus, modal trap/Esc/return focus, labels, progress/announcements work. |
| Swagger/contract drift | Build + manual inspection | DTOs, responses, error statuses and generated client types agree; document remaining response-schema gap. |

## 5. Edge cases to hit

- Amounts: `0`, `0.00`, `0.001`, `1234567890123`, negative and scientific notation; also `0.01`, `999999999999.99`, `allocated=0`.
- Dates: `2026-02-30`, `2028-02-29`, `2026-02-29`, 2000/2100 bounds, `2100-12`, and injected clocks around Nairobi midnight (20:59–21:01 UTC).
- Search: `%`, `_`, `\`, `'`, `"`, Unicode, empty query and maximum length.
- Pagination 0/1/100/101/very large/overrun; simultaneous transaction POST with one key, same key different body, retry after 24 h.
- Contributor editing another user's row; viewer mutation; owner versus admin; removed member's live token; household switch with pending cached request.
- Archived category reuse, income budget, duplicate budget race, past_due write, expired read, missing Idempotency-Key.
- Login with existing/new device; resend cooldown; invite signup then accept and switch; two browser tabs refreshing concurrently.

## 6. Data integrity SQL

Run against a disposable local database:

```sql
SELECT t.id FROM transactions t LEFT JOIN categories c ON (c.household_id,c.id,c.type)=(t.household_id,t.category_id,t.type) WHERE c.id IS NULL;
SELECT b.id FROM budgets b LEFT JOIN categories c ON (c.household_id,c.id,c.type)=(b.household_id,b.category_id,b.category_type) WHERE c.id IS NULL;
SELECT id,amount FROM transactions WHERE amount<=0;
SELECT id,allocated,period_month FROM budgets WHERE allocated<0 OR extract(day from period_month)<>1;
SELECT household_id,category_id,period_month,count(*) FROM budgets GROUP BY 1,2,3 HAVING count(*)>1;
SELECT household_id,type,sum(amount) FROM transactions WHERE deleted_at IS NULL GROUP BY 1,2 ORDER BY 1,2;
SELECT household_id,category_id,date_trunc('month',date)::date AS month,sum(amount) FROM transactions WHERE deleted_at IS NULL AND type='expense' GROUP BY 1,2,3 ORDER BY 1,2,3;
SELECT count(*) FROM audit_events WHERE action IN ('category.create','category.update','category.archive','transaction.create','transaction.update','transaction.delete','budget.create','budget.update','budget.delete');
```

For a hand-computed fixture, insert income 100.00 and expenses 25.10 + 1.20 in one month: summary income 100.00, expenses 26.30, net 73.70. Soft-delete the 1.20 row: expenses 25.10, net 74.90; budget spent falls by 1.20.

## 7. UI checklist and intentional differences

On Dashboard, Transactions, Budgets and auth: trigger loading, empty, API failure/retry, invalid form, 403/402, disabled pending submit, delete confirmation and read-only state. Use keyboard only: Tab/Shift+Tab, Enter, Escape, focus return from modal; check labels/errors with a screen reader. Compare both themes at 390 px and 1440 px to `docs/reference-screenshots/`. Intentional differences: real API values instead of sample data, three dashboard stats instead of a fake goals stat, no upcoming bills, "Net (income − expenses)" instead of available balance, real six-month chart/legend, no CSV export, real name/household/date, category-id selections, soft-delete confirmation, later-release placeholders. Flag any other visual change.

## 8. Verification status and recommended order

The implementer ran **no** format/lint/typecheck/build/tests/integration/migration deploy/diff/browser walkthrough at the owner's request. `pnpm db:generate` and `pnpm --filter @famfin/web add react-router-dom` ran as implementation steps. Known shortcuts and risks are in `docs/09-phase-2-report.md`.

Run in this order: (1) migration deploy and `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code`, (2) `pnpm format:check`, `pnpm lint`, `pnpm build`, `pnpm typecheck`, (3) existing `pnpm test`, API/worker integration suites, (4) new real-Postgres API tests for tenant/RBAC, decimal/calendar, uniqueness/idempotency/concurrency, (5) Playwright auth→transaction→budget→dashboard and switch/cache, (6) visual/accessibility review. Record all commands/results and fix defects before asking the owner to pass the Phase 2 gate.
