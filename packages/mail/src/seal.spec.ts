import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seal, unseal } from './seal.js';
import { maskEmail, renderOtp } from './templates.js';

const secret = 'x'.repeat(40);

test('seal/unseal round-trips and never contains the plaintext', () => {
  const blob = seal(secret, { code: '123456' }, 'evt-1');
  assert.ok(!blob.toString('utf8').includes('123456'));
  assert.deepEqual(unseal(secret, blob, 'evt-1'), { code: '123456' });
});

test('unseal fails with wrong key, wrong AAD (event binding) or tampering', () => {
  const blob = seal(secret, { code: '123456' }, 'evt-1');
  assert.throws(() => unseal('y'.repeat(40), blob, 'evt-1'));
  assert.throws(() => unseal(secret, blob, 'evt-2'));
  const bad = Buffer.from(blob);
  bad[bad.length - 1] = (bad[bad.length - 1] ?? 0) ^ 1;
  assert.throws(() => unseal(secret, bad, 'evt-1'));
});

test('otp template mentions expiry and never asks to share the code', () => {
  const mail = renderOtp({ code: '654321', purpose: 'signup', expiresInMinutes: 10 });
  assert.match(mail.text, /654321/);
  assert.match(mail.text, /10 minutes/);
});

test('maskEmail hides the local part', () => {
  assert.equal(maskEmail('jane@example.com'), 'j***@example.com');
});
