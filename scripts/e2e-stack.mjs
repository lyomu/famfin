// Starts the full local stack for browser E2E: web (vite) + worker + API. Local fake email only.
// Playwright's webServer runs this and waits for the API health URL; the API is started LAST,
// after Vite answers, so "API ready" implies the whole stack is reachable.
// Requires: Docker services up (pnpm services:up) and built apps (pnpm build).
import { spawn } from 'node:child_process';

const env = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://famfin:famfin_dev_only@127.0.0.1:5433/famfin',
  REDIS_URL: 'redis://127.0.0.1:6379',
  APP_BASE_URL: 'http://localhost:5173',
  API_BASE_URL: 'http://localhost:3000',
  CORS_ORIGINS: 'http://localhost:5173',
  JWT_ACCESS_SECRET: 'dev-only-jwt-access-secret-replace-me-0001',
  REFRESH_TOKEN_PEPPER: 'dev-only-refresh-token-pepper-replace-me-0002',
  OTP_HMAC_SECRET: 'dev-only-otp-hmac-secret-replace-me-000003',
  // Local fake provider only (Mailpit). The env schema refuses this in production.
  EMAIL_PROVIDER: 'smtp-local',
  ENABLE_FAKE_PROVIDERS: 'true',
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: '1025',
  EMAIL_FROM_ADDRESS: 'notifications@famfin.app',
  SWAGGER_ENABLED: 'true',
  // Test-friendly limits so many sign-ups from one machine are not throttled.
  RATE_LIMIT_AUTH_PER_MINUTE: '1000',
  OTP_RESEND_COOLDOWN_SECONDS: '0',
  OTP_MAX_SENDS_PER_HOUR: '1000',
  REDIS_KEY_PREFIX: `famfin:e2e:${Date.now()}:`,
  ...process.env,
};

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

run('pnpm', ['exec', 'vite', '--port', '5173', '--strictPort'], 'apps/web');
run('node', ['dist/main.js'], 'apps/worker');
await waitFor('http://localhost:5173/');
run('node', ['dist/main.js'], 'apps/api');
await new Promise(() => {}); // keep running until Playwright stops us
