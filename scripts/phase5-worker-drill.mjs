// Local-only Phase 5 gate drill. Requires built packages, local Docker services and a throwaway DB.
// Never point this at production or real billing credentials.
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { FakeBillingProvider, loadEnv } from '../packages/config/dist/index.js';
import { createPrisma, Prisma } from '../packages/db/dist/index.js';

const requireWorker = createRequire(resolve('apps/worker/package.json'));
const Redis = requireWorker('ioredis');
const dbUrl = process.env.DATABASE_URL;
if (
  !dbUrl ||
  !/^postgresql:\/\/[^@]+@(?:127\.0\.0\.1|localhost):5433\/famfin_.*(?:verify|drill|test)/.test(
    dbUrl,
  )
)
  throw new Error(
    'Use a throwaway local famfin_*verify/drill/test PostgreSQL database on port 5433.',
  );
const prefix = `famfin:p5-drill:${randomUUID()}:`;
const shared = {
  ...process.env,
  NODE_ENV: 'development',
  DATABASE_URL: dbUrl,
  REDIS_URL: 'redis://127.0.0.1:6379',
  APP_BASE_URL: 'http://localhost:5173',
  API_BASE_URL: 'http://localhost:3000',
  CORS_ORIGINS: 'http://localhost:5173',
  JWT_ACCESS_SECRET: 'dev-only-jwt-access-secret-replace-me-0001',
  REFRESH_TOKEN_PEPPER: 'dev-only-refresh-token-pepper-replace-me-0002',
  OTP_HMAC_SECRET: 'dev-only-otp-hmac-secret-replace-me-000003',
  ENABLE_FAKE_PROVIDERS: 'true',
  BILLING_PROVIDER: 'fake',
  MPESA_ENV: 'sandbox',
  EMAIL_FROM_ADDRESS: 'notifications@famfin.app',
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: '1025',
  REDIS_KEY_PREFIX: prefix,
  PORT: '3000',
};
for (const key of [
  'MPESA_CONSUMER_KEY',
  'MPESA_CONSUMER_SECRET',
  'MPESA_SHORTCODE',
  'MPESA_PASSKEY',
  'MPESA_CALLBACK_URL',
])
  delete shared[key];
const env = loadEnv({ ...shared, EMAIL_PROVIDER: 'none' });
const prisma = createPrisma(dbUrl);
const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
const provider = new FakeBillingProvider(env, redis);
const processes = new Set();
const logDir = join(tmpdir(), `famfin-p5-drill-${randomUUID()}`);

function start(name, script, emailProvider = 'none') {
  const output = createWriteStream(`${logDir}-${name}.log`);
  const child = spawn(process.execPath, [script], {
    cwd: resolve('.'),
    env: { ...shared, EMAIL_PROVIDER: emailProvider },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdout.pipe(output, { end: false });
  child.stderr.pipe(output, { end: false });
  processes.add(child);
  child.once('exit', () => {
    processes.delete(child);
    output.end();
  });
  return child;
}
async function until(label, check, timeout = 90_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await delay(500);
  }
  throw new Error(`Timed out waiting for ${label}; inspect ${logDir}-*.log`);
}
async function stop(child) {
  if (!child || child.exitCode !== null) return;
  child.kill();
  await Promise.race([new Promise((resolveExit) => child.once('exit', resolveExit)), delay(5000)]);
}

try {
  const api = start('api', 'apps/api/dist/main.js');
  let first = start('worker-a', 'apps/worker/dist/main.js');
  let second = start('worker-b', 'apps/worker/dist/main.js');
  await until(
    'API readiness',
    async () => {
      try {
        return (await fetch('http://localhost:3000/api/v1/health/ready')).ok;
      } catch {
        return false;
      }
    },
    20_000,
  );
  const now = new Date();
  const old = await prisma.user.create({
    data: {
      email: `p5-old.${randomUUID()}@example.test`,
      passwordHash: 'x',
      fullName: 'Old Owner',
      emailVerifiedAt: now,
    },
  });
  const replacement = await prisma.user.create({
    data: {
      email: `p5-new.${randomUUID()}@example.test`,
      passwordHash: 'x',
      fullName: 'New Owner',
      emailVerifiedAt: now,
    },
  });
  const household = await prisma.household.create({
    data: { name: 'P5 drill', ownerUserId: old.id },
  });
  await prisma.householdMember.createMany({
    data: [
      { householdId: household.id, userId: old.id, role: 'owner' },
      { householdId: household.id, userId: replacement.id, role: 'administrator' },
    ],
  });
  await prisma.subscription.create({
    data: {
      householdId: household.id,
      trialStartedAt: now,
      trialEndsAt: new Date(now.getTime() + 30 * 86400000),
    },
  });
  const invoice = await prisma.invoice.create({
    data: {
      householdId: household.id,
      createdByUserId: old.id,
      planCode: 'monthly',
      amount: new Prisma.Decimal('299.00'),
      currency: 'KES',
      periodDays: 30,
    },
  });
  const initiated = await provider.initiateStk({
    attemptId: randomUUID(),
    phone: '254700000000',
    amount: '299.00',
    currency: 'KES',
    now: new Date(now.getTime() - 60_000),
  });
  await prisma.paymentAttempt.create({
    data: {
      householdId: household.id,
      invoiceId: invoice.id,
      provider: 'fake',
      status: 'pending',
      msisdnMasked: '25470****00',
      merchantRequestId: initiated.merchantId,
      checkoutRequestId: initiated.checkoutId,
      initiatedAt: new Date(now.getTime() - 60_000),
      nextCheckAt: new Date(now.getTime() - 60_000),
    },
  });
  // Restart a worker between scheduler ticks while the attempt is due.
  await delay(5000);
  await stop(second);
  second = start('worker-b-restarted', 'apps/worker/dist/main.js');
  await until(
    'one paid invoice',
    async () => (await prisma.invoice.findUnique({ where: { id: invoice.id } }))?.status === 'paid',
  );
  await delay(3000);
  const sub = await prisma.subscription.findUniqueOrThrow({ where: { householdId: household.id } });
  const attempts = await prisma.paymentAttempt.findMany({
    where: { invoiceId: invoice.id, status: 'succeeded' },
  });
  const receipts = await prisma.outboxEvent.findMany({
    where: { dedupeKey: `payment_receipt:${invoice.id}` },
  });
  if (
    sub.version !== 1 ||
    attempts.length !== 1 ||
    !attempts[0].receiptNumber ||
    receipts.length !== 1
  )
    throw new Error('Duplicate payment application or receipt detected.');
  await stop(first);
  await stop(second);
  await prisma.$transaction(async (tx) => {
    await tx.householdMember.updateMany({
      where: { householdId: household.id, userId: old.id },
      data: { role: 'administrator' },
    });
    await tx.householdMember.updateMany({
      where: { householdId: household.id, userId: replacement.id },
      data: { role: 'owner' },
    });
    await tx.household.update({
      where: { id: household.id },
      data: { ownerUserId: replacement.id },
    });
  });
  first = start('worker-mail', 'apps/worker/dist/main.js', 'smtp-local');
  await until(
    'old Owner receipt skipped',
    async () =>
      (await prisma.outboxEvent.findUnique({ where: { id: receipts[0].id } }))?.status ===
      'expired',
    20_000,
  );
  const mailpit = await fetch(
    `http://127.0.0.1:8025/api/v1/search?query=${encodeURIComponent(`to:${old.email}`)}`,
  );
  const messages = (await mailpit.json()).messages;
  if (messages.length) throw new Error('Old Owner received a message.');
  console.log(
    JSON.stringify({
      apiReady: true,
      workerProcesses: 2,
      restartedOne: true,
      subscriptionVersion: sub.version,
      succeededAttempts: attempts.length,
      receiptEvents: receipts.length,
      oldOwnerReceipt: 'skipped',
      oldOwnerMailpitMessages: 0,
      scratchLogs: logDir,
    }),
  );
  await stop(first);
  await stop(api);
} finally {
  for (const child of processes) child.kill();
  await prisma.$disconnect();
  await redis.quit();
}
