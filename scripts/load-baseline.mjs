// Local-only scheduler throughput baseline (docs/00 §15 "Load"). Requires built packages
// (pnpm build) and local Docker services (pnpm services:up). Never point this at staging or
// production: source and target are guarded to loopback and a disposable famfin_* database.
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import pg from 'pg';
import { FakeBillingProvider, loadEnv } from '../packages/config/dist/index.js';

const requireWorker = createRequire(resolve('apps/worker/package.json'));
const { Redis } = requireWorker('ioredis');
import { createPrisma, Prisma } from '../packages/db/dist/index.js';
import { reconcileBilling } from '../apps/worker/dist/billing.js';
import { sweepBills, sweepBudgets } from '../apps/worker/dist/notifications.js';

if (process.env.LOAD_BASELINE !== 'local-only')
  throw new Error('Set LOAD_BASELINE=local-only to run this local baseline');
const dbUrl = process.env.DATABASE_URL ?? '';
const source = new URL(dbUrl);
if (
  !['127.0.0.1', 'localhost'].includes(source.hostname) ||
  !/^famfin_load_[a-z0-9_]+$/.test(source.pathname.slice(1))
)
  throw new Error('DATABASE_URL must be a local, disposable famfin_load_* database');

const HOUSEHOLDS = Number(process.env.LOAD_HOUSEHOLDS ?? 1000);
const PENDING_PAYMENTS = Number(process.env.LOAD_PAYMENTS ?? 300);

function sh(cmd, args) {
  // shell: true so this resolves pnpm's .cmd/.ps1 shim on Windows; args are fixed literals below,
  // never user/DB-supplied, so this does not introduce an injection risk.
  const r = spawnSync(cmd, args, { stdio: 'inherit', env: process.env, shell: true });
  if (r.status !== 0)
    throw new Error(`${cmd} ${args.join(' ')} exited ${r.status} (${r.error ?? ''})`);
}

console.log(`Creating and migrating ${source.pathname.slice(1)}...`);
const dbName = source.pathname.slice(1);
const maintenance = new URL(source);
maintenance.pathname = '/postgres';
const admin = new pg.Client({ connectionString: maintenance.toString() });
await admin.connect();
try {
  await admin.query(`CREATE DATABASE "${dbName}"`);
} finally {
  await admin.end();
}
sh('pnpm', ['--filter', '@famfin/db', 'exec', 'prisma', 'migrate', 'deploy']);

const env = loadEnv({
  ...process.env,
  NODE_ENV: 'development',
  DATABASE_URL: dbUrl,
  REDIS_URL: process.env.REDIS_URL ?? 'redis://127.0.0.1:6379',
  APP_BASE_URL: 'http://localhost:5173',
  API_BASE_URL: 'http://localhost:3000',
  JWT_ACCESS_SECRET: 'load-baseline-jwt-access-secret-0000000001',
  REFRESH_TOKEN_PEPPER: 'load-baseline-refresh-pepper-00000000002',
  OTP_HMAC_SECRET: 'load-baseline-otp-hmac-secret-000000000003',
  ENABLE_FAKE_PROVIDERS: 'true',
  BILLING_PROVIDER: 'fake',
  MPESA_ENV: 'sandbox',
  REDIS_KEY_PREFIX: `famfin:load:${randomUUID()}:`,
});
const prisma = createPrisma(dbUrl);
const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
const provider = new FakeBillingProvider(env, redis);
const clock = { now: () => new Date() };

async function seedBillsAndBudgets() {
  console.log(`Seeding ${HOUSEHOLDS} households with bills + budgets...`);
  const today = new Date();
  const periodMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  const dueToday = new Date(today.toISOString().slice(0, 10) + 'T00:00:00.000Z');
  const dueIn3 = new Date(dueToday.getTime() + 3 * 86_400_000);
  for (let i = 0; i < HOUSEHOLDS; i++) {
    const owner = await prisma.user.create({
      data: {
        email: `load.${i}.${randomUUID()}@example.test`,
        passwordHash: 'x',
        fullName: `Load User ${i}`,
        emailVerifiedAt: today,
      },
    });
    const household = await prisma.household.create({
      data: { name: `Load household ${i}`, ownerUserId: owner.id },
    });
    await prisma.householdMember.create({
      data: { householdId: household.id, userId: owner.id, role: 'owner' },
    });
    const category = await prisma.category.create({
      data: {
        householdId: household.id,
        name: 'Load category',
        nameKey: 'load category',
        type: 'expense',
      },
    });
    await prisma.bill.createMany({
      data: [
        {
          householdId: household.id,
          createdByUserId: owner.id,
          name: 'Bill due today',
          categoryId: category.id,
          amount: new Prisma.Decimal('1000.00'),
          dueDate: dueToday,
        },
        {
          householdId: household.id,
          createdByUserId: owner.id,
          name: 'Bill due in 3 days',
          categoryId: category.id,
          amount: new Prisma.Decimal('500.00'),
          dueDate: dueIn3,
        },
      ],
    });
    await prisma.budget.create({
      data: {
        householdId: household.id,
        categoryId: category.id,
        periodMonth,
        allocated: new Prisma.Decimal('5000.00'),
        createdByUserId: owner.id,
      },
    });
    if ((i + 1) % 200 === 0) console.log(`  seeded ${i + 1}/${HOUSEHOLDS}`);
  }
}

async function seedPendingPayments() {
  console.log(`Seeding ${PENDING_PAYMENTS} pending payment attempts...`);
  const now = new Date();
  for (let i = 0; i < PENDING_PAYMENTS; i++) {
    const owner = await prisma.user.create({
      data: {
        email: `load-bill.${i}.${randomUUID()}@example.test`,
        passwordHash: 'x',
        fullName: `Load Billing ${i}`,
        emailVerifiedAt: now,
      },
    });
    const household = await prisma.household.create({
      data: { name: `Load billing household ${i}`, ownerUserId: owner.id },
    });
    await prisma.householdMember.create({
      data: { householdId: household.id, userId: owner.id, role: 'owner' },
    });
    const invoice = await prisma.invoice.create({
      data: {
        householdId: household.id,
        createdByUserId: owner.id,
        planCode: 'monthly',
        amount: new Prisma.Decimal('299.00'),
        currency: 'KES',
        periodDays: 30,
      },
    });
    const ids = await provider.initiateStk({
      attemptId: randomUUID(),
      phone: '254700000000',
      amount: '299.00',
      currency: 'KES',
      now,
    });
    await prisma.paymentAttempt.create({
      data: {
        householdId: household.id,
        invoiceId: invoice.id,
        provider: 'fake',
        status: 'pending',
        msisdnMasked: '25470****00',
        merchantRequestId: ids.merchantId,
        checkoutRequestId: ids.checkoutId,
        initiatedAt: new Date(now.getTime() - 60_000),
        nextCheckAt: new Date(now.getTime() - 60_000),
      },
    });
  }
}

function pctl(sorted, p) {
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

try {
  await seedBillsAndBudgets();
  await seedPendingPayments();

  const results = {};

  let t0 = performance.now();
  const billEvents = await sweepBills(prisma, clock);
  results.sweepBills = { ms: Math.round(performance.now() - t0), events: billEvents };

  t0 = performance.now();
  const budgetEvents = await sweepBudgets(prisma, clock);
  results.sweepBudgets = { ms: Math.round(performance.now() - t0), events: budgetEvents };

  // The real cron calls reconcileBilling every 30s with LIMIT 100/tick; drain the backlog here
  // and report both total time and the number of 30s ticks a real deployment would need.
  const tickMs = [];
  let drained = 0;
  for (;;) {
    const ts = performance.now();
    const n = await reconcileBilling({ prisma, redis, env, clock });
    tickMs.push(performance.now() - ts);
    drained += n;
    if (n === 0) break;
  }
  const sortedTicks = [...tickMs].sort((a, b) => a - b);
  results.reconcileBilling = {
    attemptsDrained: drained,
    ticks: tickMs.length,
    estimatedRealWorldSeconds: tickMs.length * 30, // one real tick every 30s
    perTickMsP50: Math.round(pctl(sortedTicks, 50)),
    perTickMsP95: Math.round(pctl(sortedTicks, 95)),
  };

  console.log(
    JSON.stringify({ households: HOUSEHOLDS, pendingPayments: PENDING_PAYMENTS, results }, null, 2),
  );
} finally {
  await prisma.$disconnect();
  await redis.quit();
  // Drop the disposable database so repeated runs never accumulate load-test data.
  const dropper = new pg.Client({ connectionString: maintenance.toString() });
  await dropper.connect();
  try {
    await dropper.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1`,
      [dbName],
    );
    await dropper.query(`DROP DATABASE IF EXISTS "${dbName}"`);
  } finally {
    await dropper.end();
  }
}
