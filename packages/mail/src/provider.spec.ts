import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ResendProvider } from './provider.js';

const message = { to: 'a@example.com', from: 'n@example.com', subject: 's', text: 't' };

test('Resend provider posts the message and returns the provider id', async () => {
  let sent: unknown;
  const provider = new ResendProvider('re_test', (async (_url, init) => {
    sent = JSON.parse(String(init?.body));
    return Response.json({ id: 'abc' });
  }) as typeof fetch);
  assert.deepEqual(await provider.send(message), { providerMessageId: 'abc' });
  assert.deepEqual(sent, {
    from: 'FamFin <n@example.com>',
    to: ['a@example.com'],
    subject: 's',
    text: 't',
  });
});

test('Resend provider failures expose only the status code', async () => {
  const provider = new ResendProvider('re_test', (async () =>
    Response.json({ message: 'a@example.com' }, { status: 422 })) as typeof fetch);
  await assert.rejects(provider.send(message), (e: Error & { code?: string }) => {
    return e.code === 'resend_422' && !/example|re_test/.test(e.message);
  });
});
