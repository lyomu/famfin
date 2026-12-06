// Starts the full local stack for browser E2E: web (vite) + worker + API. Local fake email only.
// Playwright's webServer runs this and waits for the API health URL; the API is started LAST,
// after Vite answers, so "API ready" implies the whole stack is reachable.
// Requires: Docker services up (pnpm services:up) and built apps (pnpm build).
import { spawn } from 'node:child_process';

const env = {
  ...process.env,
  NODE_ENV: 'development',
  DATABASE_URL:
    process.env.DATABASE_URL ?? 'postgresql://famfin:famfin_dev_only@127.0.0.1:5433/famfin',
  REDIS_URL: process.env.REDIS_URL ?? 'redis://127.0.0.1:6379',
  APP_BASE_URL: process.env.APP_BASE_URL ?? 'http://localhost:5173',
  API_BASE_URL: process.env.API_BASE_URL ?? 'http://localhost:3000',
  CORS_ORIGINS: process.env.APP_BASE_URL ?? 'http://localhost:5173',
  JWT_ACCESS_SECRET: 'dev-only-jwt-access-secret-replace-me-0001',
  REFRESH_TOKEN_PEPPER: 'dev-only-refresh-token-pepper-replace-me-0002',
  OTP_HMAC_SECRET: 'dev-only-otp-hmac-secret-replace-me-000003',
  // Local fake provider only (Mailpit). The env schema refuses this in production.
  EMAIL_PROVIDER: 'smtp-local',
  ENABLE_FAKE_PROVIDERS: 'true',
  BILLING_PROVIDER: 'fake',
  MPESA_ENV: 'sandbox',
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: '1025',
  EMAIL_FROM_ADDRESS: 'notifications@famfin.app',
  SWAGGER_ENABLED: 'true',
  // Test-friendly limits so many sign-ups from one machine are not throttled.
  RATE_LIMIT_AUTH_PER_MINUTE: '1000',
  OTP_RESEND_COOLDOWN_SECONDS: '0',
  OTP_MAX_SENDS_PER_HOUR: '1000',
  REDIS_KEY_PREFIX: `famfin:e2e:${Date.now()}:`,
};
// Browser tests must only use loopback services and an explicitly disposable database.
const e2eDb = new URL(env.DATABASE_URL);
const e2eRedis = new URL(env.REDIS_URL);
if (
  !['127.0.0.1', 'localhost'].includes(e2eDb.hostname) ||
  !['127.0.0.1', 'localhost'].includes(e2eRedis.hostname) ||
  (!['famfin', 'famfin_ci'].includes(e2eDb.pathname.slice(1)) &&
    !/^\/famfin_admin_int_[a-z0-9_]+$/.test(e2eDb.pathname))
)
  throw new Error('E2E requires loopback Postgres/Redis and a disposable famfin database');
const webUrl = new URL(env.APP_BASE_URL),
  apiUrl = new URL(env.API_BASE_URL);
for (const url of [webUrl, apiUrl]) {
  if (
    !['localhost', '127.0.0.1'].includes(url.hostname) ||
    url.protocol !== 'http:' ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw new Error('E2E app/API URLs must be loopback HTTP origins.');
}
env.PORT = apiUrl.port || '80';
// Never pass inherited payment credentials to a browser test process.
for (const key of [
  'MPESA_CONSUMER_KEY',
  'MPESA_CONSUMER_SECRET',
  'MPESA_SHORTCODE',
  'MPESA_PASSKEY',
  'MPESA_CALLBACK_URL',
])
  delete env[key];

const children = [];
function run(cmd, args, cwd) {
  const child = spawn(cmd, args, {
    cwd,
    env,
    stdio: 'inherit',
    shell: process.platform === 'win32' && cmd === 'pnpm',
  });
  children.push(child);
  child.on('exit', (code) => {
    if (code) console.error(`[e2e-stack] ${cmd} ${args.join(' ')} exited with ${code}`);
  });
  return child;
}
function stop() {
  for (const c of children) c.kill();
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
process.on('exit', stop);

async function waitFor(url, ms = 60000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if ((await fetch(url)).status < 500) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`timeout waiting for ${url}`);
}

// Invoke Vite directly so cleanup owns the Node process on Windows too (no shell child tree).
run(
  process.execPath,
  ['node_modules/vite/bin/vite.js', '--port', webUrl.port || '80', '--strictPort'],
  'apps/web',
);
run('node', ['dist/main.js'], 'apps/worker');
await waitFor(env.APP_BASE_URL);
run('node', ['dist/main.js'], 'apps/api');
await new Promise(() => {}); // keep running until Playwright stops us
