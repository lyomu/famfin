import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { registerUser, startApp, uniqueEmail } from './harness.js';
import type { Browser, Ctx } from './harness.js';

let ctx: Ctx;
before(async () => {
  ctx = await startApp({ BILLING_PROVIDER: 'fake', ENABLE_FAKE_PROVIDERS: 'true' });
});
after(async () => {
  await ctx?.close();
});

const key = () => `billing_${randomUUID()}`;
const request = { planCode: 'monthly', phone: '0700000000' };

async function member(owner: Browser, role: 'administrator' | 'contributor' | 'viewer') {
  const email = uniqueEmail('billing-member');
  const invited = await owner.call('POST', '/household/invite', { body: { email, role } });
  assert.equal(invited.status, 201);
  const token = await ctx.readInviteToken(invited.body.id as string);
  const user = await registerUser(ctx, { email, inviteToken: token });
  assert.equal(
    (await user.b.call('POST', '/household/invitations/accept', { body: { token } })).status,
    200,
  );
  return user;
}

test('catalog, untrusted callback, idempotency and invoice snapshot', async () => {
  const { b, householdId } = await registerUser(ctx);
  const plans = await b.call('GET', '/billing/plans');
  assert.equal(plans.status, 200);
  assert.deepEqual(
    plans.body.map((p: { amount: string; periodDays: number }) => [p.amount, p.periodDays]),
    [
      ['299.00', 30],
      ['2999.00', 365],
    ],
  );
  const idempotencyKey = key();
  const first = await b.call('POST', '/billing/subscribe', {
    body: request,
    headers: { 'Idempotency-Key': idempotencyKey },
  });
  assert.equal(first.status, 202, JSON.stringify(first.body));
  assert.equal(first.body.status, 'pending');
  const replay = await b.call('POST', '/billing/subscribe', {
    body: request,
    headers: { 'Idempotency-Key': idempotencyKey },
  });
  assert.equal(replay.status, 202);
  assert.equal(replay.body.id, first.body.id);
  const changed = await b.call('POST', '/billing/subscribe', {
    body: { ...request, phone: '0700000001' },
    headers: { 'Idempotency-Key': idempotencyKey },
  });
  assert.equal(changed.status, 422);
  const attempt = await ctx.db.paymentAttempt.findUniqueOrThrow({
    where: { id: first.body.id as string },
  });
  const invoice = await ctx.db.invoice.findUniqueOrThrow({ where: { id: attempt.invoiceId } });
  assert.equal(invoice.householdId, householdId);
  assert.equal(invoice.amount.toFixed(2), '299.00');
  assert.equal(invoice.periodDays, 30);
  assert.equal(invoice.status, 'pending');
  const callback = {
    Body: {
      stkCallback: {
        CheckoutRequestID: attempt.checkoutRequestId,
        MerchantRequestID: attempt.merchantRequestId,
        ResultCode: 0,
        CallbackMetadata: { Item: [{ Name: 'PhoneNumber', Value: 'REDACT_ME' }] },
      },
    },
  };
  assert.equal(
    (await ctx.browser().call('POST', '/billing/mpesa/callback', { body: callback })).status,
    202,
  );
  assert.equal(
    (await ctx.browser().call('POST', '/billing/mpesa/callback', { body: callback })).status,
    202,
  );
  const events = await ctx.db.providerEvent.findMany({
    where: { checkoutRequestId: attempt.checkoutRequestId },
  });
  assert.equal(events.length, 1);
  assert.ok(!JSON.stringify(events[0]?.payload).includes('REDACT_ME'));
  assert.equal(
    (await ctx.db.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).status,
    'pending',
  );
  assert.equal((await b.call('GET', '/billing/status')).body.entitlement.status, 'trialing');
  assert.equal((await b.call('GET', `/billing/payments/${randomUUID()}`)).status, 404);
});

test('concurrent requests keep one pending invoice and one open attempt', async () => {
  const { b, householdId } = await registerUser(ctx);
  const results = await Promise.all(
    Array.from({ length: 4 }, () =>
      b.call('POST', '/billing/subscribe', {
        body: request,
        headers: { 'Idempotency-Key': key() },
      }),
    ),
  );
  assert.equal(
    results.filter((r) => r.status === 202).length,
    1,
    JSON.stringify(results.map((r) => [r.status, r.body.code])),
  );
  assert.ok(results.every((r) => [202, 409].includes(r.status)));
  assert.equal(
    await ctx.db.invoice.count({ where: { householdId: householdId!, status: 'pending' } }),
    1,
  );
  assert.equal(
    await ctx.db.paymentAttempt.count({
      where: { householdId: householdId!, status: { in: ['initiated', 'pending', 'reconciling'] } },
    }),
    1,
  );
});

test('unconfirmed initiation remains pending and a retry cannot risk a second charge', async () => {
  const { b, householdId } = await registerUser(ctx);
  const failed = await b.call('POST', '/billing/subscribe', {
    body: { planCode: 'monthly', phone: '0700000006' },
    headers: { 'Idempotency-Key': key() },
  });
  assert.equal(failed.status, 503);
  assert.equal(failed.body.code, 'payment_initiation_unconfirmed');
  const invoice = await ctx.db.invoice.findFirstOrThrow({ where: { householdId: householdId! } });
  const attempt = await ctx.db.paymentAttempt.findFirstOrThrow({
    where: { invoiceId: invoice.id },
  });
  assert.equal(invoice.status, 'pending');
  assert.equal(attempt.status, 'reconciling');
  assert.equal(attempt.checkoutRequestId, null);
  const retry = await b.call('POST', '/billing/retry', { headers: { 'Idempotency-Key': key() } });
  assert.equal(retry.status, 409);
  assert.equal(await ctx.db.paymentAttempt.count({ where: { invoiceId: invoice.id } }), 1);
});

test('billing roles, active membership and Owner recovery across effective states', async () => {
  const owner = await registerUser(ctx);
  const other = await registerUser(ctx);
  const members = await Promise.all(
    ['administrator', 'contributor', 'viewer'].map((role) =>
      member(owner.b, role as 'administrator' | 'contributor' | 'viewer'),
    ),
  );
  const sub = await ctx.db.subscription.findUniqueOrThrow({
    where: { householdId: owner.householdId! },
  });
  const now = ctx.clock.now();
  const states = ['trialing', 'active', 'past_due', 'expired', 'canceled'] as const;
  for (const state of states) {
    const start = new Date(now.getTime() - 10 * 86400000);
    const end = new Date(now.getTime() + (state === 'active' ? 86400000 : -86400000));
    await ctx.db.subscription.update({
      where: { id: sub.id },
      data:
        state === 'trialing'
          ? {
              status: 'trialing',
              trialEndsAt: new Date(now.getTime() + 86400000),
              currentPeriodStart: null,
              currentPeriodEnd: null,
              graceEndsAt: null,
              cancelAtPeriodEnd: false,
              planCode: null,
            }
          : {
              status: state,
              currentPeriodStart: start,
              currentPeriodEnd: end,
              graceEndsAt: new Date(end.getTime() + (state === 'expired' ? 0 : 3 * 86400000)),
              cancelAtPeriodEnd: state === 'canceled',
              planCode: 'monthly',
            },
    });
    assert.equal((await owner.b.call('GET', '/billing/status')).status, 200, state);
    assert.equal((await owner.b.call('GET', '/billing/plans')).status, 200, state);
    assert.equal((await owner.b.call('GET', '/billing/invoices')).status, 200, state);
    assert.equal(
      (await owner.b.call('GET', `/billing/payments/${other.userId}`)).status,
      404,
      state,
    );
    for (const m of members) {
      assert.equal((await m.b.call('GET', '/billing/status')).status, 200, state);
      assert.equal((await m.b.call('GET', '/billing/plans')).status, 200, state);
      assert.equal((await m.b.call('GET', '/billing/invoices')).status, 403, state);
      assert.equal(
        (
          await m.b.call('POST', '/billing/subscribe', {
            body: request,
            headers: { 'Idempotency-Key': key() },
          })
        ).status,
        403,
        state,
      );
      assert.equal(
        (await m.b.call('PATCH', '/billing/renewal', { body: { optIn: false } })).status,
        403,
        state,
      );
    }
  }
  const removed = members[0]!;
  await ctx.db.householdMember.updateMany({
    where: { householdId: owner.householdId!, userId: removed.userId },
    data: { status: 'removed', removedAt: now },
  });
  assert.equal((await removed.b.call('GET', '/billing/status')).status, 403);
});
