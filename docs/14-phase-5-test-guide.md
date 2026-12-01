# Phase 5 test guide — for the separate verification session

**Do not treat this guide as evidence of tests run.** Phase 5 was code work only. Nothing was exercised at application runtime in the implementation session. Use throwaway local accounts, phone numbers and databases. Never configure live M-Pesa or real credentials; no real charge is authorized.

## 1. Setup and exact commands

From the repository root on `phase-5-subscription-billing`:

```powershell
pnpm install --frozen-lockfile
pnpm services:up
Copy-Item .env.example .env
# In .env set ENABLE_FAKE_PROVIDERS=true, BILLING_PROVIDER=fake, EMAIL_PROVIDER=smtp-local.
# Keep MPESA_ENV=sandbox; leave all MPESA_* credentials empty. Use the throwaway local DB URL.
pnpm db:generate
pnpm db:deploy
pnpm build
pnpm dev:api
# In separate terminals:
pnpm dev:worker
pnpm dev:web
```

Run the API and worker only after verifying the local `.env` values. Mailpit is at `http://localhost:8025`; the browser is at `http://localhost:5173`. If the repository's existing setup requires extra Phase 2 env configuration, follow `docs/09-phase-2-test-guide.md`. For a fresh DB, create a throwaway Postgres database, point `DATABASE_URL` at it, then deploy and diff. Do not use production data.

```powershell
$env:DATABASE_URL='postgresql://famfin:famfin_dev_only@127.0.0.1:5433/famfin'
pnpm --dir packages/db exec prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code
docker exec famfin-dev-postgres-1 psql -U famfin -d postgres -c 'CREATE DATABASE famfin_p5_verify OWNER famfin;'
$env:DATABASE_URL='postgresql://famfin:famfin_dev_only@127.0.0.1:5433/famfin_p5_verify'
pnpm --dir packages/db exec prisma migrate deploy
pnpm --dir packages/db exec prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code
```

Run the dev and fresh diffs in the same separate verification session, then restore `DATABASE_URL` to the intended throwaway application database before starting the app.

Fake outcome: a normalized Kenyan mobile ending in `000` succeeds, `001` simulates user cancellation, `002` insufficient funds, `003` stays pending, `004` succeeds after 90 seconds, and `005` returns amount `1.00` to exercise mismatch. Use syntactically valid **throwaway** numbers such as `0700000000` through `0700000005` (check whether local phone validation accepts them; do not send to the real network). The fake status is stored in Redis for seven days. The worker reconciles attempts at least 30 seconds old every 30 seconds. There is no fake callback required for success; callbacks can be posted separately to test untrusted capture.

For deterministic tests, inject `{ now: () => fixedDate }` into `sweepBilling` and `reconcileBilling` in `apps/worker/src/billing.ts`. `AppModule.register(env, { clock })` supports an injected API clock. Advance the clock around trial end, paid period end, three day grace, 30/365 day terms and the Nairobi day boundary. Do not alter system time or use a live provider to do so.

## 2. Changed contracts and data

Tables: `billing_profiles`, `invoices`, `payment_attempts`, `provider_events`; existing `subscriptions` is reused. All invoice/attempt rows carry a household ID. Amounts are `numeric(14,2)` and API decimal strings. Constraints: positive amount, KES, allowed plan/period/status, valid paid period, normalized phone/consent, composite tenant FK, one pending invoice per household, one open attempt per invoice, unique checkout and receipt per provider, unique callback dedupe hash. `payment_attempts.next_check_at` rotates reconciliation fairly through bounded batches. SQL migration is wrapped in `BEGIN/COMMIT`, with rollback notes. The receipt count invariant spans tables and is enforced by the application transaction; verify it under concurrency.

Environment: `BILLING_PROVIDER=none|fake|daraja-sandbox`, `MPESA_ENV=sandbox|live` (live rejected), `MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET`, `MPESA_SHORTCODE`, `MPESA_PASSKEY`, `MPESA_CALLBACK_URL`. The last five are required only for `daraja-sandbox`. `ENABLE_FAKE_PROVIDERS=true` is required for local fake and rejected in production. No dependency was added.

Jobs: `billing-reconcile` each 30 seconds and `billing-daily` at 06:15 Africa/Nairobi. Templates: `payment_receipt`, `payment_failed`, `subscription_renewing_soon`, `subscription_canceled`. All use the existing outbox and send-time owner/membership recheck. Billing preferences do not suppress mandatory receipts/failures.

## 3. Endpoints and expected behavior

All paths begin `/api/v1`. Except callback, every route needs a valid session and active membership of the session's selected household. The billing access kind bypasses the finance entitlement restriction in trialing, active, past_due, expired and canceled. Owner only means Administrator, Contributor and Viewer get `403 forbidden`; foreign payment IDs get `404 not_found`.

| Route                                   | Role and input                                                          | Success                                                                                             | Main error codes                                                                                                                                                                          |
| --------------------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /billing/plans`                    | Any member                                                              | `[{"code":"monthly","amount":"299.00","currency":"KES","periodDays":30}, …]`                        | `401 unauthenticated`, `403 no_active_household/not_a_member`                                                                                                                             |
| `GET /billing/status`                   | Any member                                                              | `{role,canManageBilling,entitlement,renewalOptIn,billingPhoneMasked,pendingPaymentId,providerMode}` | same                                                                                                                                                                                      |
| `GET /billing/invoices?page=1&limit=25` | Owner                                                                   | `{items,total,page,limit}`; receipt masked                                                          | `403 forbidden`, validation errors                                                                                                                                                        |
| `POST /billing/subscribe`               | Owner, `Idempotency-Key` 16–64 alphanumeric/`_`/`-`; `{planCode,phone}` | `202` with `{id,invoiceId,status,msisdnMasked,…}`. Persists invoice+attempt before STK.             | `400 invalid_plan/invalid_phone/validation_failed`, `409 payment_pending/plan_change_unavailable`, `422 idempotency_key_reused`, `503 billing_unavailable/payment_initiation_unconfirmed` |
| `POST /billing/retry`                   | Owner, key                                                              | `202` new attempt on latest failed invoice                                                          | `409 billing_phone_required/nothing_to_retry/payment_pending`, `422 idempotency_key_reused`, `503` provider errors                                                                        |
| `POST /billing/cancel`                  | Owner, key, `{cancelAtPeriodEnd:boolean}`                               | Updated billing status; un-cancel allowed before paid end                                           | `409 no_paid_period`, `422 idempotency_key_reused`                                                                                                                                        |
| `PATCH /billing/renewal`                | Owner, `{optIn:boolean,phone?}`                                         | Updated billing status/consent time                                                                 | `400 billing_phone_required/invalid_phone`                                                                                                                                                |
| `GET /billing/payments/:id`             | Owner, UUID                                                             | Attempt status; `succeeded` only after worker verification                                          | `404 not_found`, `403 forbidden`                                                                                                                                                          |
| `POST /billing/mpesa/callback`          | Public, untrusted STK callback shape                                    | `202 {"accepted":true}` only after redacted durable insert/dedupe; no access change                 | `429 rate_limited`, database error if durable capture unavailable                                                                                                                         |

Example, after signing in and selecting a household (substitute the in-memory bearer token):

```powershell
$headers = @{ Authorization='Bearer <LOCAL_ACCESS_TOKEN>'; 'Idempotency-Key'='phase5_local_1234567890' }
Invoke-RestMethod http://localhost:3000/api/v1/billing/plans -Headers $headers
Invoke-RestMethod http://localhost:3000/api/v1/billing/subscribe -Method POST -Headers $headers -ContentType 'application/json' -Body '{"planCode":"monthly","phone":"0700000000"}'
Invoke-RestMethod http://localhost:3000/api/v1/billing/mpesa/callback -Method POST -ContentType 'application/json' -Body '{"Body":{"stkCallback":{"CheckoutRequestID":"unknown","MerchantRequestID":"unknown","ResultCode":0,"CallbackMetadata":{"Item":[{"Name":"PhoneNumber","Value":"REDACT_ME"}]}}}}'
```

The callback request above must not activate access and must not store `REDACT_ME`. Verify the callback capture is deduplicated on replay. Never put real account data in these examples.

## 4. State machines

- Subscription: `trialing` until exact `trialEndsAt`, then effective `expired`; verified payment → `active`; paid period end → effective `past_due` for three days, then `expired`; scheduled cancellation retains `active` until paid end, then `canceled`; verified renewal → `active`. Access is computed from timestamps at request time, independent of the daily mirror job.
- Invoice: `pending` → `paid` only with independently matched provider evidence; or `failed` on verified failure. A retry changes a failed invoice back to `pending` with a new attempt. An uncertain initiation remains pending for investigation. `void` is reserved; no public action creates it.
- Attempt: `initiated` → `pending` after STK acceptance → `succeeded` only after independent checkout/merchant/amount/currency/receipt match, `failed` on verified failure, or `reconciling` on uncertain/mismatched evidence. Unknown/timeout never grants access. `cancelled`/`timeout` are reserved status values in this first implementation.

## 5. Requirement-to-test matrix (write and run in this separate session)

| Requirement  | Priority verification                                                                                                                                                                                                   |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D01          | Catalog amounts and 30/365 day periods; invoice snapshot unaffected by client amount or later catalog change; no floating point money.                                                                                  |
| D08          | Stored billing phone separate from account; consent timestamp; no prompt without opt-in; manual renewal; early payment extends from `max(oldEnd, verifiedTime)` without proration; late success goes to reconciliation. |
| P5-1         | For all five states, test Owner, Administrator, Contributor and Viewer on every billing read/mutation. Owner recovery routes work while expired/canceled; foreign IDs are 404.                                          |
| P5-2         | Cancel retains paid access until end; trial cancellation refused; un-cancel before end; cancellation mail once.                                                                                                         |
| P5-3         | Trial exact expiry, paid end, 3 day grace read-only, grace expiry; direct request-time checks with scheduler stopped.                                                                                                   |
| P5-4         | Callback spoof, replay, duplicate, unknown ID, wrong shape, wrong merchant, wrong amount/currency, stale failure after success, early callback and two workers: no callback-only access or double extension.            |
| docs/05 gate | Sandbox-only proof, fake outcome matrix, owner paywall recovery, invoice/payment history, renewal prompt consent, no real charge, 390/1440 px visual/a11y review.                                                       |

Start tests with callback trust and double extension, then idempotent subscribe and one pending invoice under concurrent requests, then role/state access and period math. Exercise failure email after retry; a prior failure notice should remain deliverable when a new attempt is pending. Test unknown provider responses and Redis loss. Inject a fake clock at the Nairobi midnight edge. Remove/transfer the Owner mid-payment and verify no notice reaches a removed recipient. Check two workers and restarts do not create two prompts. Inspect that no logs, audit metadata, outbox payloads or provider events contain full phone, receipt, secret or callback body. Inspect Mailpit only with throwaway data.

## 6. Data-integrity queries

Run against the throwaway test DB, with known seeded scenarios; investigate any row returned:

```sql
SELECT household_id, count(*) FROM invoices WHERE status='pending' GROUP BY household_id HAVING count(*)>1;
SELECT invoice_id, count(*) FROM payment_attempts WHERE status IN ('initiated','pending','reconciling') GROUP BY invoice_id HAVING count(*)>1;
SELECT provider,checkout_request_id,count(*) FROM payment_attempts WHERE checkout_request_id IS NOT NULL GROUP BY 1,2 HAVING count(*)>1;
SELECT provider,receipt_number,count(*) FROM payment_attempts WHERE receipt_number IS NOT NULL GROUP BY 1,2 HAVING count(*)>1;
SELECT i.id,count(a.id) FILTER (WHERE a.status='succeeded' AND a.receipt_number IS NOT NULL) AS receipts FROM invoices i LEFT JOIN payment_attempts a ON a.invoice_id=i.id WHERE i.status='paid' GROUP BY i.id HAVING count(a.id) FILTER (WHERE a.status='succeeded' AND a.receipt_number IS NOT NULL)<>1;
SELECT id FROM invoices WHERE status='paid' AND (period_start IS NULL OR period_end<=period_start);
SELECT id FROM provider_events WHERE payload::text ~* '(PhoneNumber|Passkey|access_token|PIN)';
SELECT id FROM outbox_events WHERE type LIKE 'email.payment_%' AND payload::text ~* '(PhoneNumber|receipt_number|msisdn)';
```

Compare subscription `current_period_end` with paid invoice `period_end` and `version` before/after duplicate events. Query the entitlement API at exact timestamps to check that stored status mirror cannot grant stale access.

## 7. UI review and known risk

Check loading, empty, error/retry, invalid phone, pending, timeout, verified success, read-only roles, expired/canceled paywall, Owner Billing/Settings/switch, cancellation dialog, keyboard/focus/labels/live announcements, light/dark at 390 px and 1440 px against `docs/reference-screenshots/`. Verify prices are API-driven and the sandbox/no-real-charge label is visible. The owner-pending logo, top bar and refresh grace window must remain unchanged.

Highest suspected runtime failures: Nest callback/public/throttle behavior; transaction locks and races; worker scheduler/reconciliation during concurrent jobs; provider result variants; invoice attempt state and failure mail after retry; web polling and household switch; layout at mobile widths. Daraja successful query intentionally stays `reconciling` until an independent evidence contract is approved. No startup, runtime, browser, email or payment behavior was verified in the code session.
