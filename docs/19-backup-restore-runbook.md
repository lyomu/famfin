# Backup and restore runbook

Status: local drill procedure documented and verified; production backup infrastructure, RPO/RTO agreement and a staging restore rehearsal remain outstanding release gates (see `docs/17-phase-6-decisions.md` and `docs/18-phase-6-report.md`).

## Client/server version requirement (found 2026-12-01)

`pg_dump` and `pg_restore` **must be the same major version as the target PostgreSQL server, or older**. A newer client can emit session-settings commands the server does not recognize, and the restore fails.

Concretely: this project's Docker Compose services run `postgres:16-alpine`. A `pg_dump` from PostgreSQL 18 emits `SET transaction_timeout = 0;` in its custom-format header, which PostgreSQL 16 rejects with:

```
pg_restore: error: could not execute query: ERROR:  unrecognized configuration parameter "transaction_timeout"
Command was: SET transaction_timeout = 0;
```

**Before running `scripts/backup-restore-drill.mjs` or any real backup/restore, confirm `pg_dump --version` / `pg_restore --version` on the operator's PATH match (or predate) the server's major version** (currently 16.x). Options:

- Run the drill/backup from inside a container pinned to the server's image (e.g. `docker exec <postgres-container> pg_dump ...`), which is guaranteed to match.
- Install a matching major-version client on the operator workstation and put it first on PATH for the session (do not rely on whatever PostgreSQL client version happens to already be installed).
- When the server version changes (a version bump), re-pin the client version used for backups and re-run the drill before relying on it.

This was verified by reproducing the failure with a mismatched v18 client against the v16 server, then confirming an equivalent dump/restore succeeds with matching v16 client tools run through the Postgres container itself, with identical row counts across `billing_profiles`, `invoices`, `payment_attempts`, `provider_events`, `subscriptions` and `retention_holds`, and zero orphan/duplicate-receipt violations.

## Local drill procedure

`scripts/backup-restore-drill.mjs` is opt-in and guarded to loopback/disposable databases only — see its header comments and `docs/18-phase-6-report.md` for the full guard review. To run it locally with version-matched tools:

```powershell
# Ensure the Postgres client on PATH matches the server's major version (see above).
$env:FAMFIN_RESTORE_DRILL = 'local-only'
$env:DATABASE_URL = 'postgresql://famfin:famfin_dev_only@127.0.0.1:5433/famfin'   # or any famfin_* disposable DB
node scripts/backup-restore-drill.mjs
```

The script dumps the source database, creates a randomly named disposable target database, restores into it, compares `billing_profiles`/`invoices`/`payment_attempts`/`provider_events`/`subscriptions`/`notification_log`/`audit_events`/`retention_holds` row counts and billing-integrity invariants (orphan invoices/attempts, duplicate receipts) between source and restored target, prints the result and duration as JSON, then drops the disposable database and scratch dump file. Stop the API and worker before running it against any database they might be writing to.

## Still outstanding (production release gate)

- Automated encrypted backups with point-in-time recovery on the production PostgreSQL host (managed Postgres such as RDS/Supabase/Neon, or equivalent).
- An agreed RPO/RTO with the Owner.
- A restore rehearsal performed in the actual staging environment (not just this local drill), with the same version-pinning discipline documented above.
- Deletion-tombstone replay on restore, per the D10 approved schedule (`docs/17-phase-6-decisions.md`): a restored backup must not resurrect data a retention/erasure job had already removed.
- Restricting backup access to least-privilege operators and logging admin access to backups, per `docs/04-security-billing-operations.md`.
