# Phase 3 test and verification handover

**Status:** implementation is unverified. The owner requested a separate testing session. Write tests there; first treat compilation, migration drift, and browser behavior as unknown. Stay within Phase 3 and use local fake services only.

## 1. Run locally

Use Node 22.12+, pnpm 9, Docker, and PowerShell from the repo root. These credentials are local examples only. Set the same variables in each API/worker terminal:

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

Then run `node apps/api/dist/main.js`, `node apps/worker/dist/main.js`, and `pnpm dev:web` in separate terminals. Open `http://localhost:5173`; sign up with a disposable local account. Read verification mail at `http://localhost:8025`. Swagger is at the local API's `/api/docs` route if enabled. `pnpm exec playwright test` starts its own stack. See `docs/09-phase-2-test-guide.md` for existing test setup. Apply migrations only to a local disposable DB; compare drift on both this DB and a newly migrated empty DB with `pnpm --filter @famfin/db exec prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` (adjust package working directory if needed).

## 2. Changes to inspect

See `docs/11-phase-3-report.md` for the file map and implementation decisions. The new migration creates `goals`, `goal_contributions`, `debts`, `debt_repayments`, `bills`, and `bill_payments`; adds tenant composite FKs, positive amount/check bounds, `(household_id,id)` uniques, one-active-payment partial unique index, and linked transaction source checks. No new dependencies or environment variables. Transaction JSON adds `linked` and `source`; summary adds `position`. The UI adds five pages and two dashboard figures. There is no data import.

## 3. API behavior inventory

All paths below use `/api/v1`, bearer authentication, and active household membership. Read means trialing/active/past_due; write means trialing/active; `export` includes expired/canceled. Common failures: 401 `unauthenticated`, 403 `not_a_member`/`forbidden`, 402 `subscription_restricted`, 400 `validation_failed` (including unknown fields), 404 `not_found`. A foreign parent is 404; a foreign, archived, or income expense category is 422 `invalid_category`. Money is a decimal string; dates are `YYYY-MM-DD` within 2000–2100. List defaults: page 1, limit 25, maximum 100. All figure-changing requests require `Idempotency-Key` (16–64 alphanumeric/underscore/hyphen): a same-body replay returns 200, a different body returns 422 `idempotency_key_reused`.

| Route                                            | Roles       | Input and success                                                                       | Additional failures                                    |
| ------------------------------------------------ | ----------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `GET /goals`                                     | all         | `includeArchived?`; `{items,page,limit,total,totals:{saved,target}}`                    | 400 query                                              |
| `POST /goals`                                    | Owner/Admin | `name,target,targetDate?,alreadySaved?` → 201 goal                                      | 422 `exceeds_target`                                   |
| `GET /goals/:id`                                 | all         | Goal with remaining/percentSaved                                                        | 404                                                    |
| `PATCH /goals/:id`                               | Owner/Admin | `name?,target?,targetDate?` (null clears), `archived?` → goal                           | 422 `target_below_saved`                               |
| `DELETE /goals/:id`                              | Owner/Admin | 204 if no history                                                                       | 409 `has_history`                                      |
| `POST /goals/:id/contribute`                     | Owner/Admin | `amount,date?` + key → 201 contribution                                                 | 422 `exceeds_target`, `archived`                       |
| `GET /goals/:id/contributions`                   | all         | Paginated history, reversed included                                                    | 404                                                    |
| `POST /goals/:id/contributions/:entryId/reverse` | Owner/Admin | `reason?` + key → 200 reversed entry                                                    | 409 `already_reversed`, 422 `archived`                 |
| `GET /debts`                                     | all         | `includeArchived?`; totals outstanding                                                  | 400 query                                              |
| `POST /debts`                                    | Owner/Admin | `name,original,balance?,monthlyPayment,dueDate` → 201 debt                              | 422 `invalid_balance`                                  |
| `GET /debts/:id`                                 | all         | Debt, paid/status                                                                       | 404                                                    |
| `PATCH /debts/:id`                               | Owner/Admin | Name, monthly payment, due date, archive; original/opening balance only with no history | 422 `has_history`, `invalid_balance`                   |
| `DELETE /debts/:id`                              | Owner/Admin | 204 if no history                                                                       | 409 `has_history`                                      |
| `POST /debts/:id/repay`                          | Owner/Admin | `amount,date?,categoryId,method` + key → 201 repayment with transactionId               | 422 `exceeds_balance`, `archived`, `invalid_category`  |
| `GET /debts/:id/repayments`                      | all         | Paginated history, reversed included                                                    | 404                                                    |
| `POST /debts/:id/repayments/:entryId/reverse`    | Owner/Admin | `reason?` + key → 200 reversed entry                                                    | 409 `already_reversed`, `linked_record_conflict`       |
| `GET /bills`                                     | all         | `status?,from?,to?,includeArchived?,page?,limit?`; status from Nairobi date             | 400 query/range                                        |
| `POST /bills`                                    | Owner/Admin | `name,categoryId,amount,dueDate` → 201 bill                                             | 422 `invalid_category`                                 |
| `GET /bills/:id`                                 | all         | Bill and current paid status/payment ID                                                 | 404                                                    |
| `PATCH /bills/:id`                               | Owner/Admin | Name/category/amount/due/archive; paid bill permits name/archive only                   | 422 `paid_bill`, `invalid_category`                    |
| `DELETE /bills/:id`                              | Owner/Admin | 204 if no history                                                                       | 409 `has_history`                                      |
| `PATCH /bills/:id/pay`                           | Owner/Admin | `method,paidDate?` + key → `{bill,payment}`                                             | 409 `already_paid`; 422 `archived`, `invalid_category` |
| `GET /bills/:id/payments`                        | all         | Paginated payment history                                                               | 404                                                    |
| `POST /bills/:id/reverse-payment`                | Owner/Admin | `reason?` + key → bill                                                                  | 409 `not_paid`, `linked_record_conflict`               |
| `GET /reports/summary`                           | all         | Existing filters/body plus `position`                                                   | 400 invalid filters                                    |
| `GET /reports/export.csv`                        | Owner/Admin | Transaction filters `from,to,type,categoryId,q`; streamed CSV attachment                | 400 invalid filters                                    |
| `GET /reports/export.json`                       | Owner       | Full household streamed JSON, even expired/canceled                                     | 403 other roles                                        |

`GET /transactions` adds `linked:boolean` and `source:{type,id}|null`. Existing PATCH/DELETE must reject a linked row with 422 `linked_record`; `canEdit` must be false. The six key-based operations are contribute, goal reverse, repay, debt reverse, pay, and bill reverse. An invalid/missing key is 400; all route/DTO validation still applies.

Example, with an active expense category and a local bearer token:

```http
POST /api/v1/debts HTTP/1.1
Authorization: Bearer <token>
Content-Type: application/json

{"name":"School loan","original":"1000.00","balance":"750.00","monthlyPayment":"100.00","dueDate":"2026-12-15"}

POST /api/v1/debts/<debt-id>/repay HTTP/1.1
Authorization: Bearer <token>
Content-Type: application/json
Idempotency-Key: repay-example-0001

{"amount":"100.00","date":"2026-11-30","categoryId":"<expense-category-id>","method":"Bank"}
```

Expect repayment `{amount:"100.00",transactionId:"...",reversed:false,...}`; debt balance `650.00`; one expense transaction with amount `100.00`, `source.type:"debt_repayment"`, `source.id` equal to the repayment ID, `linked:true`, `canEdit:false`. Summary expenses rise exactly `100.00`. A bill payment gives the same linked-expense pattern and `{bill:{status:"paid"},payment:{transactionId:"..."}}`. A goal contribution changes saved but creates no transaction and changes no cash flow total.

## 4. Requirement-to-test matrix

★ denotes likely defects. Use real PostgreSQL for integration, fake injected `CLOCK` for date boundaries, and Playwright/manual work for UI.

| Rule                            | Test              | Exact assertion                                                                                                        |
| ------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Approved P3-1 roles             | API integration   | Owner/Admin mutations succeed; Contributor/Viewer get 403; all active members can read.                                |
| P3-2 goal bound ★               | DB/API            | Saved never exceeds target; exact target accepted, one cent over rejected; target cannot drop below saved.             |
| P3-3 history/archive            | API/DB            | No-history DELETE 204; any history including reversed gives 409; archive preserves rows.                               |
| P3-4 reversals ★                | DB/API            | Entry remains marked reversed, linked expense soft-deleted exactly once, cache restored, audit row written atomically. |
| P3-5 single full bill payment ★ | DB/API            | Paid amount equals bill amount; one active payment per bill under concurrency.                                         |
| P3-6 exports                    | API               | CSV Owner/Admin only; full JSON Owner only and available expired/canceled; both audited with counts only.              |
| P3-7 dates                      | unit/API          | Real inclusive 2000–2100 dates; Nairobi today defaults; future dates accepted.                                         |
| Tenant FKs/identity ★           | DB/API            | Direct foreign parent/category inserts fail; foreign IDs return 404; removed member's token loses access.              |
| Goal cache ★                    | DB/API            | `saved = opening_saved + SUM(active contributions)` after create/reverse/concurrent requests.                          |
| Debt cache ★                    | DB/API            | `balance = opening_balance - SUM(active repayments)`, never negative.                                                  |
| Linked expenses ★               | DB/API            | Each active repay/pay has exactly one nondeleted expense; reversed has exactly one deleted expense; no double count.   |
| Idempotency ★                   | API/concurrency   | Same key/body returns same entry and 200; altered body 422; distinct keys cannot overspend or pay twice.               |
| Bill status                     | unit/API          | Active payment wins; otherwise overdue iff dueDate precedes Nairobi today; due today upcoming.                         |
| Position totals                 | DB/API            | Nonarchived goal/debt/bill sums match SQL; no position sum enters income/expenses/net.                                 |
| CSV correctness ★               | unit/API          | Full filtered row set in date/created/id order, CRLF/escaping/formula safety, no page cap, tenant scope.               |
| JSON completeness ★             | API/DB            | All declared sections, histories and soft-deleted transactions included; no other tenant data.                         |
| Audit redaction                 | DB                | Mutations/exports have action, ids/counts only; no names, amounts, tokens, OTPs.                                       |
| UI pages                        | Playwright/manual | All five pages render real data/actions, permissions, pending/errors, and household switch without stale data.         |
| Browser storage                 | Playwright        | Only theme preference in localStorage; no financial data or tokens in local/session storage.                           |
| Migration gate ★                | DB                | Fresh and dev DB migrate; Prisma diff prints `No difference detected` on both.                                         |

## 5. Edge cases

Run exact-balance repayment, one cent over, zero, concurrent same key and distinct keys; exact-target and one-cent-over contributions; double and concurrent reversals; reverse then repay/pay again; simultaneous bill payment; pay an overdue bill; bill due today at 20:59 and 21:00 UTC; archived category/bill/goal/debt; delete with/without any history; all roles on each route; cross-household IDs; removed member's live token; past_due writes, expired reads, and expired Owner JSON export. Test invalid date/leap day, unknown query/body properties, bad UUID, short idempotency key, and same key with changed body.

CSV payloads should start with `=`, `+`, `-`, `@`, TAB, and CR and contain commas, quotes, newlines, Unicode, outer spaces, and a 200-character description. Compare filtered export rows with the list `total`, including over 100 rows and empty results. Try exports for each role and an empty household. Confirm a linked transaction cannot be edited/deleted through `/transactions`.

## 6. Data-integrity SQL probes

Run with a disposable `:household_id` UUID after scenarios. A nonzero `delta` or `bad_count` is a failure.

```sql
SELECT g.id, g.saved - g.opening_saved - COALESCE(SUM(c.amount) FILTER (WHERE c.reversed_at IS NULL),0) AS delta
FROM goals g LEFT JOIN goal_contributions c ON c.household_id=g.household_id AND c.goal_id=g.id
WHERE g.household_id=:household_id GROUP BY g.id HAVING g.saved <> g.opening_saved + COALESCE(SUM(c.amount) FILTER (WHERE c.reversed_at IS NULL),0);

SELECT d.id, d.balance - d.opening_balance + COALESCE(SUM(r.amount) FILTER (WHERE r.reversed_at IS NULL),0) AS delta
FROM debts d LEFT JOIN debt_repayments r ON r.household_id=d.household_id AND r.debt_id=d.id
WHERE d.household_id=:household_id GROUP BY d.id HAVING d.balance <> d.opening_balance - COALESCE(SUM(r.amount) FILTER (WHERE r.reversed_at IS NULL),0);

SELECT 'repayment' kind,r.id FROM debt_repayments r LEFT JOIN transactions t ON t.household_id=r.household_id AND t.id=r.transaction_id AND t.source_type='debt_repayment' AND t.source_id=r.id AND t.type='expense' AND t.amount=r.amount
WHERE r.household_id=:household_id AND (t.id IS NULL OR (r.reversed_at IS NULL) <> (t.deleted_at IS NULL))
UNION ALL
SELECT 'payment',p.id FROM bill_payments p LEFT JOIN transactions t ON t.household_id=p.household_id AND t.id=p.transaction_id AND t.source_type='bill_payment' AND t.source_id=p.id AND t.type='expense' AND t.amount=p.amount
WHERE p.household_id=:household_id AND (t.id IS NULL OR (p.reversed_at IS NULL) <> (t.deleted_at IS NULL));

SELECT bill_id,COUNT(*) FROM bill_payments WHERE household_id=:household_id AND reversed_at IS NULL GROUP BY bill_id HAVING COUNT(*)>1;
SELECT id FROM goals WHERE household_id=:household_id AND (saved<0 OR saved>target)
UNION ALL SELECT id FROM debts WHERE household_id=:household_id AND balance<0;
```

Also query transactions with `source_type='debt_repayment'` or `'bill_payment'` using a LEFT JOIN to its respective entry and assert none lacks an entry or crosses household IDs. Compare summary income/expenses to `SUM(amount)` over nondeleted transactions by type and filter; compare each `position` field to nonarchived parent sums and unpaid bill status on the same fake clock date. Direct cross-tenant FK insert probes must fail at the database layer.

## 7. UI checklist

For Goals, Debts, Bills, Household, Reports, and the dashboard additions: exercise loading, empty, API error/retry, field validation, disabled-while-pending, confirm/reversal reason, read-only Contributor/Viewer, and past_due. Keyboard-only: Tab order, modal focus trap, Escape, return focus, visible labels and announced errors. Check light/dark, 390 px and 1440 px against `docs/reference-screenshots/`; list every intentional difference. The existing logo, top bar, and refresh-grace owner items are outside this phase. Check no `window.confirm/prompt/alert`, no dead controls, exactly one page `h1`, and no `qc.clear()` during household switching (logout may clear the cache).

## 8. Verification performed and known limits

Implementation session ran `pnpm db:generate`: first attempt failed on a missing Prisma composite unique relation, then succeeded after the schema correction. Targeted `pnpm exec prettier --write` formatted code. No tests or checks were run. No migration was deployed or drift-checked, no UI was walked, no runtime requests were made, and no visual/accessibility audit was performed. Known shortcuts/decisions are in `docs/11-phase-3-report.md`: bill lists process all tenant bills before pagination; nested JSON history can make a section large; JSON retains DB field serialization; replaying bill reversal after a new payment may return current bill state. Treat these as review items, especially the replay case.

## 9. Test order

1. Build/typecheck and migration deploy/diff, then repair compile or schema issues.
2. Real-PostgreSQL API integration for tenant/role gates, cache invariants, linked expense and reversal atomicity, and concurrent idempotency.
3. Unit/API checks for Nairobi bill status and CSV escaping/formula safety; full filtered CSV and JSON completeness.
4. Existing Phase 1/2 suites and new browser paths, followed by manual visual/accessibility review.
5. Required commands: `pnpm format:check`, `pnpm lint`, `pnpm build`, `pnpm typecheck`, `pnpm typecheck:e2e`, `pnpm test`, `pnpm --filter @famfin/api test:integration`, `pnpm --filter @famfin/worker test:integration`, `pnpm exec playwright test`, two migration diffs, and `pnpm audit --audit-level high`. Record exact results in the phase tracker; do not advance to Phase 4 before gate review.
