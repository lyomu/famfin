import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { INestApplication } from '@nestjs/common';
import { loadEnv } from '@famfin/config';
import { createApp } from '../app.factory.js';

let app: INestApplication;
let base: string;

before(async () => {
  // Unreachable dependency ports: readiness must fail honestly, not pretend to be healthy.
  const env = loadEnv({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://x:x@127.0.0.1:1/x',
    REDIS_URL: 'redis://127.0.0.1:1',
    APP_BASE_URL: 'http://localhost:5173',
    API_BASE_URL: 'http://localhost:3000',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    REFRESH_TOKEN_PEPPER: 'b'.repeat(32),
    OTP_HMAC_SECRET: 'c'.repeat(32),
  });
  app = await createApp(env);
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
});
after(async () => {
  await app.close();
});

test('GET /api/v1/health/live returns 200 without dependencies', async () => {
  const res = await fetch(`${base}/api/v1/health/live`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'ok' });
});

test('GET /api/v1/health/ready returns 503 when postgres and redis are down', async () => {
  const res = await fetch(`${base}/api/v1/health/ready`);
  assert.equal(res.status, 503);
  const body = (await res.json()) as { dependencies: Record<string, { ok: boolean }> };
  assert.equal(body.dependencies.postgres?.ok, false);
  assert.equal(body.dependencies.redis?.ok, false);
});

test('unknown routes are 404', async () => {
  const res = await fetch(`${base}/api/v1/nope`);
  assert.equal(res.status, 404);
});
