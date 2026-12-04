import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { loadEnv } from '@famfin/config';
import { createPrisma, Prisma } from '@famfin/db';
import { sweepRetention } from '../retention.js';

const env = loadEnv({
  ...process.env,
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: 'jwt-access-secret-for-tests-0123456789',
  REFRESH_TOKEN_PEPPER: 'refresh-pepper-for-tests-0123456789',
  OTP_HMAC_SECRET: 'otp-hmac-secret-for-tests-0123456789',
});
const prisma = createPrisma(env.DATABASE_URL);
const now = new Date('2026-12-01T21:00:00.000Z');
const DAY = 86_400_000;
const YEAR = 365 * DAY;
after(async () => {
  await prisma.$disconnect();
});

async function household() {
  const owner = await prisma.user.create({
    data: {
      email: `r.${randomUUID()}@example.test`,
      passwordHash: 'x',
      fullName: 'Retention test',
      emailVerifiedAt: now,
    },
  });
  const h = await prisma.household.create({
    data: { name: 'Retention test', ownerUserId: owner.id },
  });
  return h;
}

async function hold(subjectType: string, subjectId: string) {
  return prisma.retentionHold.create({
    data: { subjectType, subjectId, reason: 'test hold' },
  });
}

test('a committed operator hold serializes with cleanup and preserves the subject', async () => {
  const event = await prisma.providerEvent.create({
    data: {
      provider: 'mpesa',
      dedupeHash: randomUUID(),
      outcome: 'rejected',
      receivedAt: new Date(now.getTime() - 200 * DAY),
      processedAt: new Date(now.getTime() - 190 * DAY),
    },
  });
  let release!: () => void, acquired!: () => void;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  const locked = new Promise<void>((resolve) => {
    acquired = resolve;
  });
  const placement = prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(47203420)`;
    await tx.retentionHold.create({
      data: {
        subjectType: 'provider_event',
        subjectId: event.id,
        reason: 'Concurrent operator hold',
      },
    });
    acquired();
    await barrier;
  });
  await locked;
  let completed = false;
  const sweep = sweepRetention(prisma, now).then((result) => {
    completed = true;
    return result;
  });
  try {
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(completed, false, 'cleanup waits for operator transaction');
  } finally {
    release();
  }
  await placement;
  await sweep;
  assert.ok(await prisma.providerEvent.findUnique({ where: { id: event.id } }));
});

test('audit DELETE trigger enforces the two-year cutoff and active holds; UPDATE and TRUNCATE remain forbidden', async () => {
  const h = await household();
  const old = await prisma.auditEvent.create({
    data: {
      occurredAt: new Date(now.getTime() - 2 * YEAR - DAY),
      action: 'test.old',
      outcome: 'success',
    },
  });
  const recent = await prisma.auditEvent.create({
    data: { occurredAt: new Date(now.getTime() - DAY), action: 'test.recent', outcome: 'success' },
  });
  const heldDirect = await prisma.auditEvent.create({
    data: {
      occurredAt: new Date(now.getTime() - 2 * YEAR - DAY),
      action: 'test.held',
      outcome: 'success',
    },
  });
  await hold('audit_event', heldDirect.id);
  const heldByHousehold = await prisma.auditEvent.create({
    data: {
      occurredAt: new Date(now.getTime() - 2 * YEAR - DAY),
      action: 'test.household_held',
      outcome: 'success',
      householdId: h.id,
    },
  });
  await hold('household', h.id);

  // UPDATE remains forbidden regardless of age. Use raw SQL so the trigger's own message
  // reaches the assertion (Prisma Client's typed .update() re-wraps the driver error).
  await assert.rejects(
    prisma.$executeRaw`UPDATE audit_events SET outcome = 'failure' WHERE id = ${old.id}::uuid`,
    /append-only/,
  );
  // A direct DELETE on a row that is not yet two years old is rejected by the trigger itself,
  // independent of the application's own WHERE clause.
  await assert.rejects(
    prisma.$executeRaw`DELETE FROM audit_events WHERE id = ${recent.id}::uuid`,
    /append-only/,
  );
  // TRUNCATE remains forbidden at every age.
  await assert.rejects(prisma.$executeRawUnsafe('TRUNCATE audit_events'), /append-only/);

  const result = await sweepRetention(prisma, now);
  assert.equal(result.audits, 1);
  assert.equal(await prisma.auditEvent.findUnique({ where: { id: old.id } }), null);
  assert.ok(await prisma.auditEvent.findUnique({ where: { id: recent.id } }));
  assert.ok(await prisma.auditEvent.findUnique({ where: { id: heldDirect.id } }));
  assert.ok(await prisma.auditEvent.findUnique({ where: { id: heldByHousehold.id } }));
});

test('provider events: terminal outcomes clean up after 180 days; unresolved, mismatched-household-held and directly held events are retained', async () => {
  const h = await household();
  const invoice = await prisma.invoice.create({
    data: {
      householdId: h.id,
      createdByUserId: h.ownerUserId,
      planCode: 'monthly',
      amount: new Prisma.Decimal('299.00'),
      currency: 'KES',
      periodDays: 30,
    },
  });
  const checkoutId = `ret-${randomUUID()}`;
  await prisma.paymentAttempt.create({
    data: {
      householdId: h.id,
      invoiceId: invoice.id,
      provider: 'fake',
      status: 'succeeded',
      msisdnMasked: '25470****00',
      checkoutRequestId: checkoutId,
    },
  });
  const old = new Date(now.getTime() - 181 * DAY);
  const applied = await prisma.providerEvent.create({
    data: {
      provider: 'fake',
      dedupeHash: randomUUID(),
      outcome: 'applied',
      processedAt: old,
      payload: {},
    },
  });
  const duplicate = await prisma.providerEvent.create({
    data: {
      provider: 'fake',
      dedupeHash: randomUUID(),
      outcome: 'duplicate',
      processedAt: old,
      payload: {},
    },
  });
  const rejected = await prisma.providerEvent.create({
    data: {
      provider: 'fake',
      dedupeHash: randomUUID(),
      outcome: 'rejected',
      processedAt: old,
      payload: {},
    },
  });
  const unresolved = await prisma.providerEvent.create({
    data: {
      provider: 'fake',
      dedupeHash: randomUUID(),
      outcome: null,
      processedAt: null,
      payload: {},
    },
  });
  const reconciling = await prisma.providerEvent.create({
    data: {
      provider: 'fake',
      dedupeHash: randomUUID(),
      outcome: 'reconciling',
      processedAt: old,
      payload: {},
    },
  });
  const heldDirect = await prisma.providerEvent.create({
    data: {
      provider: 'fake',
      dedupeHash: randomUUID(),
      outcome: 'applied',
      processedAt: old,
      payload: {},
    },
  });
  await hold('provider_event', heldDirect.id);
  const heldByHousehold = await prisma.providerEvent.create({
    data: {
      provider: 'fake',
      checkoutRequestId: checkoutId,
      dedupeHash: randomUUID(),
      outcome: 'applied',
      processedAt: old,
      payload: {},
    },
  });
  await hold('household', h.id);

  const result = await sweepRetention(prisma, now);
  assert.equal(result.providerEvents, 3);
  for (const id of [applied.id, duplicate.id, rejected.id])
    assert.equal(await prisma.providerEvent.findUnique({ where: { id } }), null);
  for (const id of [unresolved.id, reconciling.id, heldDirect.id, heldByHousehold.id])
    assert.ok(await prisma.providerEvent.findUnique({ where: { id } }));
});

test('outbox cleanup: sent/expired at 90 days with notification_log children; failed at 180 days; pending and held rows retained', async () => {
  const h = await household();
  const sentOld = await prisma.outboxEvent.create({
    data: { type: 'email.test', status: 'sent', createdAt: new Date(now.getTime() - 91 * DAY) },
  });
  await prisma.notificationLog.create({
    data: { outboxEventId: sentOld.id, template: 'test', recipientMasked: '[x]', status: 'sent' },
  });
  const expiredOld = await prisma.outboxEvent.create({
    data: { type: 'email.test', status: 'expired', createdAt: new Date(now.getTime() - 91 * DAY) },
  });
  const sentRecent = await prisma.outboxEvent.create({
    data: { type: 'email.test', status: 'sent', createdAt: new Date(now.getTime() - 10 * DAY) },
  });
  const failedYoung = await prisma.outboxEvent.create({
    data: { type: 'email.test', status: 'failed', createdAt: new Date(now.getTime() - 170 * DAY) },
  });
  const failedOld = await prisma.outboxEvent.create({
    data: { type: 'email.test', status: 'failed', createdAt: new Date(now.getTime() - 181 * DAY) },
  });
  const pendingAncient = await prisma.outboxEvent.create({
    data: { type: 'email.test', status: 'pending', createdAt: new Date(now.getTime() - 5 * YEAR) },
  });
  const heldSentOld = await prisma.outboxEvent.create({
    data: {
      type: 'email.test',
      status: 'sent',
      createdAt: new Date(now.getTime() - 91 * DAY),
      householdId: h.id,
    },
  });
  await hold('household', h.id);

  const result = await sweepRetention(prisma, now);
  // sentOld, expiredOld (90-day rule) and failedOld (180-day rule) are all eligible.
  assert.equal(result.outboxEvents, 3);
  assert.equal(await prisma.outboxEvent.findUnique({ where: { id: sentOld.id } }), null);
  assert.equal(await prisma.outboxEvent.findUnique({ where: { id: expiredOld.id } }), null);
  assert.equal(
    await prisma.notificationLog.count({ where: { outboxEventId: sentOld.id } }),
    0,
    'child notification_log rows are removed with their parent outbox event',
  );
  for (const id of [sentRecent.id, failedYoung.id, pendingAncient.id, heldSentOld.id])
    assert.ok(await prisma.outboxEvent.findUnique({ where: { id } }));
  assert.equal(await prisma.outboxEvent.findUnique({ where: { id: failedOld.id } }), null);
});

test('concurrent sweeps split a shared batch of eligible audit rows with no double-delete or error', async () => {
  const old = new Date(now.getTime() - 2 * YEAR - DAY);
  const rows = await Promise.all(
    Array.from({ length: 20 }, () =>
      prisma.auditEvent.create({
        data: { occurredAt: old, action: 'test.concurrent', outcome: 'success' },
      }),
    ),
  );
  const [a, b] = await Promise.all([sweepRetention(prisma, now), sweepRetention(prisma, now)]);
  assert.equal(a.audits + b.audits, 20);
  for (const row of rows)
    assert.equal(await prisma.auditEvent.findUnique({ where: { id: row.id } }), null);
});

test('a sweep is bounded to 500 rows per table and a second pass clears the remainder', async () => {
  const old = new Date(now.getTime() - 181 * DAY);
  const values = Array.from(
    { length: 600 },
    () => `('fake', '${randomUUID()}', 'applied', '${old.toISOString()}', '{}'::jsonb)`,
  ).join(',');
  await prisma.$executeRawUnsafe(
    `INSERT INTO provider_events (provider, dedupe_hash, outcome, processed_at, payload) VALUES ${values}`,
  );
  const first = await sweepRetention(prisma, now);
  assert.equal(first.providerEvents, 500);
  const second = await sweepRetention(prisma, now);
  assert.equal(second.providerEvents, 100);
});
