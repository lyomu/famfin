import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { loadEnv, probePostgres, probeRedis } from '@famfin/config';
import { handleSystemJob, SYSTEM_QUEUE } from './system-queue.js';

const env = loadEnv();

// Fail fast: the worker must not run without its real dependencies.
const [pg, redis] = await Promise.all([probePostgres(env.DATABASE_URL), probeRedis(env.REDIS_URL)]);
if (!pg.ok || !redis.ok) {
  console.error(`Worker dependencies unavailable (postgres ok=${pg.ok}, redis ok=${redis.ok})`);
  process.exit(1);
}

// BullMQ requires maxRetriesPerRequest: null on worker connections.
const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
const worker = new Worker(SYSTEM_QUEUE, async (job) => handleSystemJob(job), { connection });
worker.on('failed', (job, err) => console.error(`job ${job?.id ?? '?'} failed: ${err.name}`));
console.log(`FamFin worker started (${env.NODE_ENV}), queue=${SYSTEM_QUEUE}`);

async function shutdown(): Promise<void> {
  await worker.close();
  connection.disconnect();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
