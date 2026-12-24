import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { loadEnv, probePostgres, probeRedis } from '@famfin/config';
import { createPrisma } from '@famfin/db';
import { ResendProvider, SmtpLocalProvider } from '@famfin/mail';
import { dispatchOutboxEvent, dueEventIds } from './dispatch.js';
import { reconcileBilling, sweepBilling } from './billing.js';
import { handleSystemJob, SYSTEM_QUEUE } from './system-queue.js';
import { sweepBills, sweepBudgets, sweepTrials, systemWorkerClock } from './notifications.js';
import { sweepRetention } from './retention.js';
import { sweepCampaigns } from './campaigns.js';
import { sweepSuspensions } from './suspensions.js';

const OUTBOX_QUEUE = 'outbox';
const POLL_MS = 2000;

const env = loadEnv();

// Fail fast: the worker must not run without its real dependencies.
const [pg, redis] = await Promise.all([probePostgres(env.DATABASE_URL), probeRedis(env.REDIS_URL)]);
if (!pg.ok || !redis.ok) {
  console.error(`Worker dependencies unavailable (postgres ok=${pg.ok}, redis ok=${redis.ok})`);
  process.exit(1);
}

const prisma = createPrisma(env.DATABASE_URL);
// 'none' sends nothing: events stay pending and secrets stay sealed. smtp-local is a fake provider
// and the env schema only permits it with ENABLE_FAKE_PROVIDERS=true (never in production).
const provider =
  env.EMAIL_PROVIDER === 'resend'
    ? new ResendProvider(env.RESEND_API_KEY as string)
    : env.EMAIL_PROVIDER === 'smtp-local'
      ? new SmtpLocalProvider(env.SMTP_HOST, env.SMTP_PORT)
      : null;

// BullMQ requires maxRetriesPerRequest: null on worker connections.
const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
const billingDeps = { prisma, redis: connection, env, clock: systemWorkerClock };
const prefix = env.REDIS_KEY_PREFIX + 'bull';
const systemQueue = new Queue(SYSTEM_QUEUE, { connection, prefix });
await systemQueue.upsertJobScheduler(
  'announcement-campaigns',
  { every: 10000 },
  { name: 'announcement-campaigns', data: {} },
);
await systemQueue.upsertJobScheduler(
  'suspension-expiry',
  { every: 60000 },
  { name: 'suspension-expiry', data: {} },
);
await systemQueue.upsertJobScheduler(
  'trial-daily',
  { pattern: '0 0 6 * * *', tz: 'Africa/Nairobi' },
  { name: 'trial-daily', data: {} },
);
await systemQueue.upsertJobScheduler(
  'bill-daily',
  { pattern: '0 5 6 * * *', tz: 'Africa/Nairobi' },
  { name: 'bill-daily', data: {} },
);
await systemQueue.upsertJobScheduler(
  'budget-daily',
  { pattern: '0 10 6 * * *', tz: 'Africa/Nairobi' },
  { name: 'budget-daily', data: {} },
);
await systemQueue.upsertJobScheduler(
  'billing-reconcile',
  { every: 30000 },
  { name: 'billing-reconcile', data: {} },
);
await systemQueue.upsertJobScheduler(
  'billing-daily',
  { pattern: '0 15 6 * * *', tz: 'Africa/Nairobi' },
  { name: 'billing-daily', data: {} },
);
if (env.RETENTION_JOBS_ENABLED)
  await systemQueue.upsertJobScheduler(
    'retention-daily',
    { pattern: '0 30 3 * * *', tz: 'Africa/Nairobi' },
    { name: 'retention-daily', data: {} },
  );
const systemWorker = new Worker(
  SYSTEM_QUEUE,
  async (job) => {
    if (job.name === 'announcement-campaigns')
      return sweepCampaigns(prisma, new Date(), env.NODE_ENV === 'production');
    if (job.name === 'suspension-expiry') return sweepSuspensions(prisma, systemWorkerClock);
    if (job.name === 'trial-daily') return sweepTrials(prisma, systemWorkerClock);
    if (job.name === 'bill-daily') return sweepBills(prisma, systemWorkerClock);
    if (job.name === 'budget-daily') return sweepBudgets(prisma, systemWorkerClock);
    if (job.name === 'billing-reconcile') return reconcileBilling(billingDeps);
    if (job.name === 'billing-daily') return sweepBilling(billingDeps);
    if (job.name === 'retention-daily') {
      if (!env.RETENTION_JOBS_ENABLED) return 'disabled';
      return sweepRetention(prisma, systemWorkerClock.now());
    }
    return handleSystemJob(job);
  },
  {
    connection,
    prefix,
  },
);
const outboxQueue = new Queue(OUTBOX_QUEUE, { connection, prefix });

const outboxWorker = new Worker(
  OUTBOX_QUEUE,
  async (job) => {
    if (!provider) return 'no_provider';
    return dispatchOutboxEvent(
      {
        prisma,
        provider,
        now: () => new Date(),
        otpHmacSecret: env.OTP_HMAC_SECRET,
        appBaseUrl: env.APP_BASE_URL,
        from: env.EMAIL_FROM_ADDRESS,
        unsubscribePepper: env.REFRESH_TOKEN_PEPPER,
        production: env.NODE_ENV === 'production',
      },
      String(job.data.eventId),
    );
  },
  { connection, prefix, concurrency: 5 },
);
for (const w of [systemWorker, outboxWorker]) {
  w.on('failed', (job, err) => console.error(`job ${job?.id ?? '?'} failed: ${err.name}`));
}

// Durable catch-up: the database outbox is the source of truth, so a restart loses nothing.
// jobId = event id dedupes concurrent enqueues; removeOnComplete lets later retries re-enqueue.
let polling = false;
const timer = setInterval(() => {
  if (polling || !provider) return;
  polling = true;
  void dueEventIds(prisma, new Date())
    .then((ids) =>
      Promise.all(
        ids.map((id) =>
          outboxQueue.add(
            'dispatch',
            { eventId: id },
            { jobId: id, removeOnComplete: true, removeOnFail: true, attempts: 1 },
          ),
        ),
      ),
    )
    .catch((e: unknown) => console.error(`outbox poll failed: ${(e as Error).name}`))
    .finally(() => {
      polling = false;
    });
}, POLL_MS);

const heartbeat = () =>
  connection
    .set(env.REDIS_KEY_PREFIX + 'worker:heartbeat', new Date().toISOString(), 'EX', 60)
    .catch(() => undefined);
void heartbeat();
const heartbeatTimer = setInterval(() => void heartbeat(), 15_000);

console.log(
  `FamFin worker started (${env.NODE_ENV}); email provider=${provider ? env.EMAIL_PROVIDER : 'none (events stay queued)'}`,
);

async function shutdown(): Promise<void> {
  clearInterval(timer);
  clearInterval(heartbeatTimer);
  await Promise.all([
    systemWorker.close(),
    outboxWorker.close(),
    outboxQueue.close(),
    systemQueue.close(),
  ]);
  await prisma.$disconnect();
  connection.disconnect();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
