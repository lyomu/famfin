import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { Queue, QueueEvents, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { loadEnv } from '@famfin/config';
import { handleSystemJob, SYSTEM_QUEUE } from '../system-queue.js';

/** Requires real Redis (pnpm services:up). Uses a unique queue name so it never touches real data. */
const env = loadEnv({
  ...process.env,
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: 'jwt-access-secret-for-tests-0123456789',
  REFRESH_TOKEN_PEPPER: 'refresh-pepper-for-tests-0123456789',
  OTP_HMAC_SECRET: 'otp-hmac-secret-for-tests-0123456789',
});
const name = `${SYSTEM_QUEUE}-test-${Date.now()}`;
const conn = () => new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
const [c1, c2, c3] = [conn(), conn(), conn()];
const queue = new Queue(name, { connection: c1 });
const worker = new Worker(name, async (job) => handleSystemJob(job), { connection: c2 });
const events = new QueueEvents(name, { connection: c3 });

after(async () => {
  await worker.close();
  await events.close();
  await queue.obliterate({ force: true });
  await queue.close();
  [c1, c2, c3].forEach((c) => c.disconnect());
});

test('a ping job is processed by the worker through real Redis', async () => {
  // Listen before queuing, or a fast job can finish before the finish event is observed.
  await events.waitUntilReady();
  const job = await queue.add('ping', { kind: 'ping' });
  const result = await job.waitUntilFinished(events, 10_000);
  assert.deepEqual(result, { pong: true });
});
