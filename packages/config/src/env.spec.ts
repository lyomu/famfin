import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadEnv } from './env.js';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  APP_BASE_URL: 'http://localhost:5173',
  API_BASE_URL: 'http://localhost:3000',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  REFRESH_TOKEN_PEPPER: 'b'.repeat(32),
  OTP_HMAC_SECRET: 'c'.repeat(32),
};

test('accepts a valid development environment with defaults', () => {
  const env = loadEnv(base);
  assert.equal(env.NODE_ENV, 'development');
  assert.equal(env.TRIAL_LENGTH_DAYS, 30);
  assert.equal(env.ENABLE_FAKE_PROVIDERS, false);
  assert.equal(env.RETENTION_JOBS_ENABLED, false);
});

test('D10 retention jobs are off by default and only turn on when explicitly set', () => {
  assert.equal(loadEnv(base).RETENTION_JOBS_ENABLED, false);
  assert.equal(loadEnv({ ...base, RETENTION_JOBS_ENABLED: 'true' }).RETENTION_JOBS_ENABLED, true);
});

test('rejects missing required variables without echoing values', () => {
  assert.throws(() => loadEnv({}), /DATABASE_URL/);
});

test('fake providers cannot be enabled in production', () => {
  assert.throws(
    () =>
      loadEnv({
        ...base,
        NODE_ENV: 'production',
        CORS_ORIGINS: 'https://app.example.com',
        ENABLE_FAKE_PROVIDERS: 'true',
      }),
    /fake providers cannot be enabled/,
  );
});

test('production requires explicit non-wildcard CORS origins', () => {
  assert.throws(() => loadEnv({ ...base, NODE_ENV: 'production' }), /CORS_ORIGINS/);
  assert.throws(() => loadEnv({ ...base, NODE_ENV: 'production', CORS_ORIGINS: '*' }), /wildcard/);
});

test('error output never contains secret values', () => {
  try {
    loadEnv({ ...base, DATABASE_URL: 'mysql://user:supersecret@host/db' });
    assert.fail('should throw');
  } catch (e) {
    assert.ok(!(e as Error).message.includes('supersecret'));
  }
});

test('secrets must be long and distinct', () => {
  assert.throws(() => loadEnv({ ...base, OTP_HMAC_SECRET: 'short' }), /OTP_HMAC_SECRET/);
  assert.throws(() => loadEnv({ ...base, OTP_HMAC_SECRET: base.JWT_ACCESS_SECRET }), /distinct/);
});

test('placeholder secrets rejected in production', () => {
  assert.throws(
    () =>
      loadEnv({
        ...base,
        NODE_ENV: 'production',
        CORS_ORIGINS: 'https://app.example.com',
        JWT_ACCESS_SECRET: 'dev-' + 'a'.repeat(40),
      }),
    /placeholder secrets/,
  );
});

test('smtp-local email provider requires explicit fake-provider opt-in', () => {
  assert.throws(() => loadEnv({ ...base, EMAIL_PROVIDER: 'smtp-local' }), /ENABLE_FAKE_PROVIDERS/);
  assert.equal(
    loadEnv({ ...base, EMAIL_PROVIDER: 'smtp-local', ENABLE_FAKE_PROVIDERS: 'true' })
      .EMAIL_PROVIDER,
    'smtp-local',
  );
});
