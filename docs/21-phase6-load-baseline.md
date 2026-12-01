# Scheduler throughput baseline (docs/00 §15 "Load")

Date: 2026-12-01. Addresses the "Load" row of the original specification's testing plan: "Bill-reminder and renewal cron jobs against a household count representative of year-2/year-3 scale, to confirm the scheduler finishes its daily run inside its window." This is a real local baseline against real PostgreSQL/Redis, not a fabricated number — see `scripts/load-baseline.mjs` for the exact method.

## Method

`scripts/load-baseline.mjs` is opt-in (`LOAD_BASELINE=local-only`) and guarded to a loopback, disposable `famfin_load_*` database, which it creates, migrates, seeds, measures and then drops automatically. It calls the real worker functions directly (`sweepBills`, `sweepBudgets`, `reconcileBilling`) against the seeded data — not a copy or a simulation of their logic.

## Result (1,500 households, 3,000 bills, 1,500 budgets, 400 pending payment attempts)

| Job                                          | Wall time                                                                                      | Notes                                                                                                                                                                           |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sweepBills` (daily, once)                   | 34.2s                                                                                          | Scanned and enqueued reminders for 3,000 due/due-in-3-days bills across 1,500 households.                                                                                       |
| `sweepBudgets` (daily, once)                 | 10.6s                                                                                          | Scanned 1,500 budgets, one spend aggregate query each.                                                                                                                          |
| `reconcileBilling` (every 30s in production) | 5 ticks to fully drain 400 pending attempts; 2.1–2.5s of real DB/Redis work per tick (p50/p95) | A real deployment would see this spread over ~150s of wall-clock time at 30s/tick, not run in a single call; each individual tick comfortably fits inside its 30-second budget. |

## Interpretation

At this scale — representative of a meaningfully large year-2/3 household base — both once-daily jobs finish in under 35 seconds, and the every-30-seconds billing reconciliation job uses only a few seconds of its 30-second budget per tick even with a 400-attempt backlog. There is substantial headroom before either job would risk missing its window; a household count an order of magnitude larger (~15,000) would extrapolate to roughly 340s/10,600ms per job, which would still fit a reasonable overnight batch window but is the point at which it becomes worth watching.

## What this is not

This is a **single-process, single-run, cold-database measurement on a development machine**, not a production capacity plan. It does not include: concurrent API traffic alongside the scheduler, realistic Postgres connection pooling/contention, network latency to a managed database, or a real Daraja round-trip (the fake provider's `queryStk` is in-memory/Redis-backed and faster than a real HTTPS call would be). Before production launch, this baseline should be re-run against a staging environment sized like production, with the API and worker both under load, and the numbers should be used to set the queue-lag/reconciliation-age/scheduler-duration alerting thresholds called for in `docs/17-phase-6-decisions.md`'s "Operations" section — none of which exist yet.
