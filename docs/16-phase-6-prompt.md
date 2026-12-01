# Prompt for the Phase 6 session

You are starting FamFin **Phase 6**: close the Phase 5 gate, then add privacy/retention policy and production-readiness review. Work in `C:\Users\gmnyo\Desktop\Engineering projects\famfin` on a new branch from `phase-5-subscription-billing` (commit `21c222d`). Read `AGENTS.md`, `docs/01-05`, `docs/14-phase-5-report.md` (including its "Gate review" section) and `docs/16-phase-6-prompt.md` (this file) first.

Phase 5 was committed with a **conditional** gate: the core billing invariants (fail-closed verification, row locks, tenant scoping, production/live-provider guards, send-time Owner recheck, migration atomicity) are verified, but four items were confirmed only by code review, not by running them. Do not treat Phase 5 as fully closed until you resolve them.

## Part A — close the Phase 5 gate (do first, before any Phase 6 feature work)

1. Run the full Playwright suite (`pnpm e2e`, no filter) at least twice. If the three previously-reported failures (two session/reload/two-tab tests, one invitation/navigation test) reproduce, root-cause and fix them — do not re-run around them. If they don't reproduce, identify why the full-suite run differs from running the files in isolation (test ordering, shared state, Mailpit/OTP contention, webServer reuse) and fix or document the mechanism, not just the symptom.
2. Perform the manual 390 px / 1440 px light/dark visual comparison against `docs/reference-screenshots/` and a keyboard/focus/live-announcement pass on the Billing page (loading, empty, pending, error, paywall, cancellation dialog, invoice history). Record findings even if everything matches.
3. With local fake billing, start the API and **two separate worker processes** against the same Postgres/Redis. Trigger reconciliation with both running, then kill and restart one mid-cycle. Confirm no duplicate receipt, no double period extension, and dedupe holds. Separately exercise a provider-initiation failure (fake or forced error) followed by retry, and an out-of-order late-success-after-failure case. Record exact steps and results.
4. Exercise a changed/removed Owner at send time: queue a billing email (e.g. via a fake successful payment), change or remove the household's Owner before the worker dispatches it, and confirm the email is skipped, not sent to the old Owner.

Update `docs/14-phase-5-report.md` and the Phase 5 row of `docs/05-implementation-plan.md` with exact commands and results. Only once all four are resolved (or their residual risk is explicitly owner-accepted) does Phase 5 move from "conditional" to a closed gate.

## Part B — Phase 6 scope

Read the Phase 6 description in `docs/05-implementation-plan.md` ("Phase 5 + privacy/retention, production review") and `docs/04-security-billing-operations.md` for the privacy/retention and release-safeguard sections already specified. Before writing code, produce a short decisions memo (same pattern as `docs/14-phase-5-handover.md` section 0) covering at least:

- **D10** (data retention, deletion and transfer policy) — still unapproved per `docs/01-product-decisions.md`. Propose concrete retention windows for financial records, audit events, provider events/redacted callback payloads, and account/household deletion or export, and how a removed member's or closed household's data is handled. Get explicit owner approval before implementing deletion or retention jobs — this is destructive and irreversible by nature.
- Production review: environment variable completeness and secret handling, what "production-like" staging means for this app, logging/PII review across all phases (not just billing), CORS/rate-limit posture, backup/restore drill for the billing tables specifically (the Phase 5 report's rollback notes require a verified restore, which has not been done), and a CI pipeline if one still doesn't exist.
- Any Daraja **live** enablement is explicitly out of scope unless the owner separately approves it in writing in this phase's decisions memo — the fail-closed sandbox behavior and `MPESA_ENV=live` rejection must not be loosened without that approval.

## Rules

Same invariants as every prior phase: tenant-scoped queries/writes/jobs enforced server-side, no floating-point money, no secrets in logs, local fake providers only unless the owner explicitly approves otherwise, no production data, no live deployment without approval. Work one phase/part at a time; do not silently resolve D10 or any other open decision — ask. Keep API DTOs, Swagger, tests and migrations synchronized. Document rollback/recovery for any new migration. Run lint/typecheck/build/unit/integration/E2E and report exact commands and results; never claim a check ran if it did not. Update the phase tracker with commands/results, remaining blockers, files changed and next phase. Do not commit unless asked, and stop for an explicit owner gate decision before any live payment, production deployment, or destructive retention/deletion job runs for real.
