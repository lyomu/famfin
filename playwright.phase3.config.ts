import { defineConfig } from '@playwright/test';
import base from './playwright.config';
// Founder fixtures may provision synthetic accounts only in this isolated loopback namespace.
const db = new URL(process.env.DATABASE_URL ?? 'postgresql://invalid/invalid');
if (
  !['127.0.0.1', 'localhost'].includes(db.hostname) ||
  !/^\/famfin_admin_int_[a-z0-9_]+$/.test(db.pathname)
)
  throw Error('Phase 3 E2E requires an isolated loopback famfin_admin_int_* database.');
export default defineConfig({
  ...base,
  testIgnore: [],
  timeout: 120_000,
  outputDir: 'e2e/.results/phase3',
  use: { ...base.use, trace: 'off', screenshot: 'off' },
});
