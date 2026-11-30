import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { INestApplication } from '@nestjs/common';
import { loadEnv } from '@famfin/config';
import { createApp } from '../app.factory.js';

/**
 * Requires real PostgreSQL and Redis (pnpm services:up) with DATABASE_URL / REDIS_URL set.
 * Fails (does not skip) when dependencies are unreachable.
 */
let app: INestApplication;
let base: string;

before(async () => {
  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    JWT_ACCESS_SECRET: 'jwt-access-secret-for-tests-0123456789',
    REFRESH_TOKEN_PEPPER: 'refresh-pepper-for-tests-0123456789',
    OTP_HMAC_SECRET: 'otp-hmac-secret-for-tests-0123456789',
  });
  app = await createApp(env);
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
});
after(async () => {
  await app.close();
});

test('readiness reports real postgres and redis as healthy', async () => {
  const res = await fetch(`${base}/api/v1/health/ready`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    status: string;
    dependencies: Record<string, { ok: boolean }>;
  };
  assert.equal(body.status, 'ok');
  assert.equal(body.dependencies.postgres?.ok, true);
  assert.equal(body.dependencies.redis?.ok, true);
});
