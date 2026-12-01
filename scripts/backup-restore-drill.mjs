// Local disposable-data backup/restore drill. Requires pg_dump and pg_restore on PATH.
// Never point this at staging or production: source and target are guarded to loopback.
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';

if (process.env.FAMFIN_RESTORE_DRILL !== 'local-only')
  throw new Error('Set FAMFIN_RESTORE_DRILL=local-only to run this local drill');
const source = new URL(process.env.DATABASE_URL ?? '');
if (
  !['127.0.0.1', 'localhost'].includes(source.hostname) ||
  !/^famfin(?:_[a-z0-9_]+)?$/.test(source.pathname.slice(1))
)
  throw new Error('Drill source must be a local disposable FamFin database');

const targetName = `famfin_restore_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const target = new URL(source);
target.pathname = `/${targetName}`;
const maintenance = new URL(source);
maintenance.pathname = '/postgres';
const scratch = await mkdtemp(join(tmpdir(), 'famfin-restore-'));
const backup = join(scratch, 'backup.dump');
const tables = [
  'billing_profiles',
  'invoices',
  'payment_attempts',
  'provider_events',
  'subscriptions',
  'outbox_events',
  'notification_log',
  'audit_events',
  'retention_holds',
];

function run(bin, args, database) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      env: {
        ...process.env,
        PGHOST: source.hostname,
        PGPORT: source.port || '5432',
        PGUSER: decodeURIComponent(source.username),
        PGPASSWORD: decodeURIComponent(source.password),
        PGDATABASE: database,
      },
      shell: false,
    });
    // Provider/connection errors can contain DSNs: never surface subprocess stderr.
    child.stderr.on('data', () => {});
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`${bin} exited ${code}`)),
    );
  });
}

async function snapshot(url) {
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    const result = {};
    for (const table of tables) {
      // Fixed identifiers only: never accept user-supplied table names.
      const rows = await client.query(`SELECT count(*)::int AS n FROM "${table}"`);
      result[table] = rows.rows[0].n;
    }
    const invariants = await client.query(`
      SELECT
        (SELECT count(*)::int FROM invoices i LEFT JOIN households h ON h.id = i.household_id
           WHERE h.id IS NULL) AS orphan_invoices,
        (SELECT count(*)::int FROM payment_attempts a LEFT JOIN invoices i ON i.id = a.invoice_id
           WHERE i.id IS NULL OR i.household_id <> a.household_id) AS orphan_attempts,
        (SELECT count(*)::int FROM payment_attempts WHERE receipt_number IS NOT NULL
           GROUP BY receipt_number HAVING count(*) > 1 LIMIT 1) AS duplicate_receipts`);
    return { counts: result, invariants: invariants.rows[0] };
  } finally {
    await client.end();
  }
}

const admin = new pg.Client({ connectionString: maintenance.toString() });
let created = false;
const started = Date.now();
await admin.connect();
try {
  const before = await snapshot(source);
  await run(
    'pg_dump',
    ['--format=custom', '--no-owner', '--no-privileges', '--file', backup],
    source.pathname.slice(1),
  );
  await admin.query(`CREATE DATABASE "${targetName}"`);
  created = true;
  await run(
    'pg_restore',
    ['--no-owner', '--no-privileges', '--exit-on-error', '--dbname', targetName, backup],
    targetName,
  );
  const after = await snapshot(target);
  if (JSON.stringify(before) !== JSON.stringify(after))
    throw new Error('Restore counts or billing invariants differ');
  if (Object.values(after.invariants).some((n) => Number(n ?? 0) !== 0))
    throw new Error('Restored billing integrity check failed');
  console.log(
    JSON.stringify({ result: 'restored', durationMs: Date.now() - started, counts: after.counts }),
  );
} finally {
  if (created) {
    await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1', [
      targetName,
    ]);
    await admin.query(`DROP DATABASE "${targetName}"`);
  }
  await admin.end();
  await rm(scratch, { recursive: true, force: true });
}
