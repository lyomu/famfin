# Reusable phase execution prompts

Run each prompt only after previous phase evidence is reviewed and relevant decision approvals are recorded in docs/01-product-decisions.md. In every phase read AGENTS.md and docs, inspect repo and previous phase report, execute only named phase, run relevant tests, update tracker and stop with evidence and blockers.

## Phase 1

Implement identity and household tenancy per docs. Use real database migrations, secure sessions and email OTP with queue/local mail provider, owner signup and invitation acceptance, active household switching, role/tenant guards, audit and trial entitlement. Enforce verified access and immediate membership revocation. Test cross-tenant read/write, new-device challenge, OTP expiry/reuse/attempts, password reset and refresh rotation. Do not implement financial modules or production billing.

## Phase 2

Implement categories, transactions, budgets and dashboard end to end. Preserve existing prototype design and reusable components; replace financial localStorage with API-backed state. Implement server-side filters, monthly budgets, canonical decimal arithmetic, Nairobi calendar dates and correct income/expense aggregates. Test role restrictions, isolation, pagination, persistence, responsive UI and calculations. No mocks or hardcoded financial data in completed features.

## Phase 3

Implement goals, debts, bills, financial histories, reports, exports and household UI using approved D06 rules. Transactions for settlements are linked atomically and idempotently, goals do not double-count expense, balance cannot go negative, linked corrections are audited. Replace all remaining financial localStorage. Test concurrency, reversals, tenant isolation, export scope and formula injection. Preserve design.

## Phase 4

Implement remaining notification templates, preferences, personal/household settings, outbox, worker and Nairobi-time scheduling. Deduplicate 3-day and due-day reminders, threshold crossing alerts and subscription event notifications. Protect secrets and OTPs, recheck recipient membership, test retries and failure recovery. Use local mail or approved staging only.

## Phase 5

Implement household plan catalog, trial countdown, server subscription guards, owner billing screens, invoice and attempt persistence, Daraja sandbox STK, polling, verified callback/reconciliation, renewals with explicit consent, past_due grace and cancellation. Confirm actual provider trust mechanism from official documentation/contract; do not invent signatures. Test spoofed/duplicate/late callbacks, amount mismatch, concurrency, state deadlines, owner recovery, and sandbox success. Never send real charges or enable production credentials.

## Phase 6

Audit all completed features against docs and approved decisions. Run full tests, negative security tests, dependency/secret scans, accessibility checks, performance and scheduler load tests, isolated backup restoration and staging smoke tests. Produce a release report with evidence, unresolved risks, exact deployment/rollback runbook, configuration checklist, legal/privacy sign-off status and monitoring. Do not deploy to production or activate live M-Pesa without explicit approval.
