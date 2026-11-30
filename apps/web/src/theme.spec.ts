import assert from 'node:assert/strict';
import { test } from 'node:test';

// Guards the AGENTS.md rule: only the harmless theme preference may use localStorage.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

test('localStorage is referenced only by theme.ts', () => {
  const offenders = files('src')
    .filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith('.spec.ts') && !f.endsWith('theme.ts'))
    .filter((f) => /localStorage|sessionStorage/.test(readFileSync(f, 'utf8')));
  assert.deepEqual(offenders, []);
});
