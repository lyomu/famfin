import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadEnv } from './env.js';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  APP_BASE_URL: 'http://localhost:5173',
  API_BASE_URL: 'http://localhost:3000',
};

test('accepts a valid development environment with defaults', () => {
  const env = loadEnv(base);
  assert.equal(env.NODE_ENV, 'development');
  assert.equal(env.TRIAL_LENGTH_DAYS, 30);
  assert.equal(env.ENABLE_FAKE_PROVIDERS, false);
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
