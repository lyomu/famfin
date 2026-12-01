import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { FakeBillingProvider, loadEnv } from '@famfin/config';
import { createPrisma, Prisma } from '@famfin/db';
import { Redis } from 'ioredis';
import { reconcileBilling } from '../billing.js';
import { dispatchOutboxEvent } from '../dispatch.js';
import type { MailMessage, MailProvider } from '@famfin/mail';

const env = loadEnv({
  ...process.env,
  NODE_ENV: 'test',
  BILLING_PROVIDER: 'fake',
  ENABLE_FAKE_PROVIDERS: 'true',
  JWT_ACCESS_SECRET: 'jwt-access-secret-for-tests-0123456789',
  REFRESH_TOKEN_PEPPER: 'refresh-pepper-for-tests-0123456789',
  OTP_HMAC_SECRET: 'otp-hmac-secret-for-tests-0123456789',
  REDIS_KEY_PREFIX: `famfin:billing-test:${randomUUID()}:`,
});
const prisma = createPrisma(env.DATABASE_URL);
const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
const provider = new FakeBillingProvider(env, redis);
const time = new Date('2026-12-01T21:00:00.000Z');
const clock = { now: () => time };
after(async () => {
  await prisma.$disconnect();
  await redis.quit();
});

async function fixture(suffix: string, plan: 'monthly' | 'annual' = 'monthly') {
  const owner = await prisma.user.create({
    data: {
      email: `b.${randomUUID()}@example.test`,
      passwordHash: 'x',
      fullName: 'Billing test',
      emailVerifiedAt: time,
    },
  });
  const household = await prisma.household.create({
    data: { name: 'Billing test', ownerUserId: owner.id },
  });
  await prisma.householdMember.create({
    data: { householdId: household.id, userId: owner.id, role: 'owner' },
  });
  await prisma.subscription.create({
    data: {
      householdId: household.id,
      trialStartedAt: time,
      trialEndsAt: new Date(time.getTime() + 30 * 86400000),
    },
  });
  const days = plan === 'monthly' ? 30 : 365;
  const amount = plan === 'monthly' ? '299.00' : '2999.00';
  const invoice = await prisma.invoice.create({
    data: {
      householdId: household.id,
      createdByUserId: owner.id,
      planCode: plan,
      amount: new Prisma.Decimal(amount),
      currency: 'KES',
      periodDays: days,
    },
  });
  const phone = `254700000${suffix}`;
  const ids = await provider.initiateStk({
    attemptId: randomUUID(),
    phone,
    amount,
    currency: 'KES',
    now: time,
  });
  const attempt = await prisma.paymentAttempt.create({
    data: {
      householdId: household.id,
      invoiceId: invoice.id,
      provider: 'fake',
      status: 'pending',
      msisdnMasked: '25470****00',
      merchantRequestId: ids.merchantId,
      checkoutRequestId: ids.checkoutId,
      initiatedAt: new Date(time.getTime() - 60000),
      nextCheckAt: new Date(time.getTime() - 60000),
    },
  });
  return { household, owner, invoice, attempt, ids };
}

test('independent fake query applies one receipt and one exact period with two reconcilers', async () => {
  const f = await fixture('000');
  await Promise.all([
    reconcileBilling({ prisma, redis, env, clock }),
    reconcileBilling({ prisma, redis, env, clock }),
  ]);
  const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id: f.invoice.id } });
  const sub = await prisma.subscription.findUniqueOrThrow({
    where: { householdId: f.household.id },
  });
  const attempt = await prisma.paymentAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } });
  assert.equal(invoice.status, 'paid');
  assert.equal(attempt.status, 'succeeded');
  assert.ok(attempt.receiptNumber);
  assert.equal(invoice.periodEnd!.getTime() - invoice.periodStart!.getTime(), 30 * 86400000);
  assert.equal(sub.version, 1);
  assert.equal(sub.currentPeriodEnd!.getTime(), invoice.periodEnd!.getTime());
  assert.equal(
    await prisma.outboxEvent.count({ where: { dedupeKey: `payment_receipt:${invoice.id}` } }),
    1,
  );
  await reconcileBilling({ prisma, redis, env, clock });
  assert.equal(
    (await prisma.subscription.findUniqueOrThrow({ where: { householdId: f.household.id } }))
      .version,
    1,
  );
});

test('amount mismatch and missing independent provider state fail closed', async () => {
  const mismatch = await fixture('005');
  const lost = await fixture('003');
  await redis.del(`${env.REDIS_KEY_PREFIX}billing:fake:${lost.ids.checkoutId}`);
  await reconcileBilling({ prisma, redis, env, clock });
  for (const f of [mismatch, lost]) {
    assert.equal(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: f.invoice.id } })).status,
      'pending',
    );
    assert.equal(
      (await prisma.subscription.findUniqueOrThrow({ where: { householdId: f.household.id } }))
        .status,
      'trialing',
    );
    assert.equal(
      (await prisma.paymentAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } })).status,
      'reconciling',
    );
  }
});

test('fake cancellation, insufficient funds, timeout and delayed success', async () => {
  const cancelled = await fixture('001');
  const insufficient = await fixture('002');
  const pending = await fixture('003');
  const delayed = await fixture('004');
  await reconcileBilling({ prisma, redis, env, clock });
  for (const f of [cancelled, insufficient]) {
    assert.equal(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: f.invoice.id } })).status,
      'failed',
    );
    assert.equal(
      (await prisma.paymentAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } })).status,
      'failed',
    );
    assert.equal(
      await prisma.outboxEvent.count({ where: { dedupeKey: `payment_failed:${f.attempt.id}` } }),
      1,
    );
  }
  for (const f of [pending, delayed])
    assert.equal(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: f.invoice.id } })).status,
      'pending',
    );
  const later = { now: () => new Date(time.getTime() + 90_000) };
  await reconcileBilling({ prisma, redis, env, clock: later });
  assert.equal(
    (await prisma.invoice.findUniqueOrThrow({ where: { id: delayed.invoice.id } })).status,
    'paid',
  );
  assert.equal(
    (await prisma.invoice.findUniqueOrThrow({ where: { id: pending.invoice.id } })).status,
    'pending',
  );
});

test('annual term and early renewal extend from the old paid end', async () => {
  const f = await fixture('000', 'annual');
  await reconcileBilling({ prisma, redis, env, clock });
  const first = await prisma.invoice.findUniqueOrThrow({ where: { id: f.invoice.id } });
  assert.equal(first.periodEnd!.getTime() - first.periodStart!.getTime(), 365 * 86400000);
  const renewedAt = new Date(time.getTime() + 86400000);
  const ids = await provider.initiateStk({
    attemptId: randomUUID(),
    phone: '254700000000',
    amount: '2999.00',
    currency: 'KES',
    now: renewedAt,
  });
  const next = await prisma.invoice.create({
    data: {
      householdId: f.household.id,
      createdByUserId: f.owner.id,
      planCode: 'annual',
      amount: new Prisma.Decimal('2999.00'),
      currency: 'KES',
      periodDays: 365,
    },
  });
  await prisma.paymentAttempt.create({
    data: {
      householdId: f.household.id,
      invoiceId: next.id,
      provider: 'fake',
      status: 'pending',
      msisdnMasked: '25470****00',
      merchantRequestId: ids.merchantId,
      checkoutRequestId: ids.checkoutId,
      initiatedAt: time,
      nextCheckAt: time,
    },
  });
  await reconcileBilling({ prisma, redis, env, clock: { now: () => renewedAt } });
  const second = await prisma.invoice.findUniqueOrThrow({ where: { id: next.id } });
  const sub = await prisma.subscription.findUniqueOrThrow({
    where: { householdId: f.household.id },
  });
  assert.equal(second.periodStart!.getTime(), first.periodEnd!.getTime());
  assert.equal(second.periodEnd!.getTime() - first.periodEnd!.getTime(), 365 * 86400000);
  assert.equal(sub.version, 2);
});

test('merchant, currency and receipt evidence must match independently', async () => {
  const cases = ['merchant', 'currency', 'receipt'] as const;
  for (const kind of cases) {
    const f = await fixture('000');
    const redisKey = `${env.REDIS_KEY_PREFIX}billing:fake:${f.ids.checkoutId}`;
    const raw = await redis.get(redisKey);
    assert.ok(raw);
    const evidence = JSON.parse(raw) as Record<string, string>;
    if (kind === 'merchant') evidence.merchantId = 'wrong-merchant';
    if (kind === 'currency') evidence.currency = 'USD';
    if (kind === 'receipt') evidence.receipt = '';
    await redis.set(redisKey, JSON.stringify(evidence));
    await reconcileBilling({ prisma, redis, env, clock });
    assert.equal(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: f.invoice.id } })).status,
      'pending',
      kind,
    );
    assert.equal(
      (await prisma.paymentAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } })).status,
      'reconciling',
      kind,
    );
    assert.equal(
      (await prisma.subscription.findUniqueOrThrow({ where: { householdId: f.household.id } }))
        .version,
      0,
      kind,
    );
  }
});

test('out-of-order late success after verified failure stays in reconciliation', async () => {
  const f = await fixture('001');
  await reconcileBilling({ prisma, redis, env, clock });
  assert.equal(
    (await prisma.invoice.findUniqueOrThrow({ where: { id: f.invoice.id } })).status,
    'failed',
  );
  const redisKey = `${env.REDIS_KEY_PREFIX}billing:fake:${f.ids.checkoutId}`;
  const value = JSON.parse((await redis.get(redisKey))!) as Record<string, string>;
  value.suffix = '000';
  await redis.set(redisKey, JSON.stringify(value));
  await prisma.providerEvent.create({
    data: {
      provider: 'fake',
      checkoutRequestId: f.ids.checkoutId,
      dedupeHash: randomUUID(),
      payload: {},
    },
  });
  await reconcileBilling({ prisma, redis, env, clock });
  assert.equal(
    (await prisma.invoice.findUniqueOrThrow({ where: { id: f.invoice.id } })).status,
    'failed',
  );
  assert.equal(
    (await prisma.subscription.findUniqueOrThrow({ where: { householdId: f.household.id } }))
      .version,
    0,
  );
  assert.equal(
    await prisma.auditEvent.count({
      where: { action: 'billing.late_success_reconciliation', targetId: f.attempt.id },
    }),
    1,
  );
});

test('payment receipt queued for a changed Owner is skipped at send time', async () => {
  const f = await fixture('000');
  await reconcileBilling({ prisma, redis, env, clock });
  const receipt = await prisma.outboxEvent.findFirstOrThrow({
    where: { dedupeKey: `payment_receipt:${f.invoice.id}` },
  });
  const replacement = await prisma.user.create({
    data: {
      email: `replacement.${randomUUID()}@example.test`,
      passwordHash: 'x',
      fullName: 'Replacement',
      emailVerifiedAt: time,
    },
  });
  await prisma.householdMember.create({
    data: { householdId: f.household.id, userId: replacement.id, role: 'administrator' },
  });
  await prisma.household.update({
    where: { id: f.household.id },
    data: { ownerUserId: replacement.id },
  });
  const sent: MailMessage[] = [];
  const capture: MailProvider = {
    name: 'capture',
    async send(message) {
      sent.push(message);
      return { providerMessageId: 'captured' };
    },
  };
  const outcome = await dispatchOutboxEvent(
    {
      prisma,
      provider: capture,
      now: () => time,
      otpHmacSecret: env.OTP_HMAC_SECRET,
      appBaseUrl: env.APP_BASE_URL,
      from: env.EMAIL_FROM_ADDRESS,
    },
    receipt.id,
  );
  assert.equal(outcome, 'skipped');
  assert.equal(sent.length, 0);
  assert.equal(
    (await prisma.outboxEvent.findUniqueOrThrow({ where: { id: receipt.id } })).status,
    'expired',
  );
});
