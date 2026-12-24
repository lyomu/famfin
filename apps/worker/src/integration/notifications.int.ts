import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, describe, test } from 'node:test';
import { loadEnv } from '@famfin/config';
import { createPrisma } from '@famfin/db';
import type { MailMessage, MailProvider } from '@famfin/mail';
import { dispatchOutboxEvent } from '../dispatch.js';
import type { DispatchDeps } from '../dispatch.js';
import { sweepSuspensions } from '../suspensions.js';
import { sweepBills, sweepBudgets, sweepTrials } from '../notifications.js';

/** Requires real PostgreSQL (pnpm services:up). Uses a fake clock and a capturing fake provider only. */
const env = loadEnv({
  ...process.env,
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: 'jwt-access-secret-for-tests-0123456789',
  REFRESH_TOKEN_PEPPER: 'refresh-pepper-for-tests-0123456789',
  OTP_HMAC_SECRET: 'otp-hmac-secret-for-tests-0123456789',
});
const prisma = createPrisma(env.DATABASE_URL);
after(() => prisma.$disconnect());

class Capture implements MailProvider {
  readonly name = 'capture';
  sent: MailMessage[] = [];
  async send(m: MailMessage) {
    this.sent.push(m);
    return { providerMessageId: `<${randomUUID()}@test>` };
  }
}
const at = (iso: string) => ({ now: () => new Date(iso) });
const deps = (p: MailProvider, iso: string): DispatchDeps => ({
  prisma,
  provider: p,
  now: () => new Date(iso),
  otpHmacSecret: 'otp-hmac-secret-for-tests-0123456789',
  appBaseUrl: 'http://localhost:5173',
  from: 'notifications@famfin.app',
});

async function user(verified = true) {
  return prisma.user.create({
    data: {
      email: `n.${randomUUID().slice(0, 8)}@example.test`,
      passwordHash: 'x',
      fullName: 'N User',
      emailVerifiedAt: verified ? new Date() : null,
    },
  });
}
type Extra = { role: 'administrator' | 'contributor' | 'viewer'; verified?: boolean };
/** Household with an owner plus the extra members requested. */
async function house(extra: Extra[] = []) {
  const owner = await user();
  const h = await prisma.household.create({ data: { name: 'N house', ownerUserId: owner.id } });
  await prisma.householdMember.create({
    data: { householdId: h.id, userId: owner.id, role: 'owner' },
  });
  const members: Record<string, string> = {};
  for (const [i, m] of extra.entries()) {
    const u = await user(m.verified ?? true);
    await prisma.householdMember.create({
      data: { householdId: h.id, userId: u.id, role: m.role },
    });
    members[`${m.role}${i}`] = u.id;
  }
  const cat = await prisma.category.create({
    data: { householdId: h.id, name: 'Food', nameKey: 'food', type: 'expense' },
  });
  return { h, owner, members, cat };
}
type House = Awaited<ReturnType<typeof house>>;
const events = (householdId: string, type: string) =>
  prisma.outboxEvent.findMany({ where: { householdId, type: `email.${type}` } });
const count = async (s: House, type: string) => (await events(s.h.id, type)).length;
const day = (d: string) => new Date(`${d}T00:00:00Z`);
const bill = (s: House, dueDate: string, extra: Record<string, unknown> = {}) =>
  prisma.bill.create({
    data: {
      householdId: s.h.id,
      createdByUserId: s.owner.id,
      name: 'Electricity',
      categoryId: s.cat.id,
      amount: '100.00',
      dueDate: day(dueDate),
      ...extra,
    },
  });
const expense = (s: House, date: string, amount: string) =>
  prisma.transaction.create({
    data: {
      householdId: s.h.id,
      categoryId: s.cat.id,
      type: 'expense',
      createdByUserId: s.owner.id,
      date: day(date),
      description: 'x',
      method: 'Cash',
      amount,
    },
  });

describe('bill reminders', () => {
  test('Nairobi window: 20:59Z is the 1st, 21:00Z the 2nd; dedupe on re-run; only eligible recipients', async () => {
    const s = await house([
      { role: 'administrator' },
      { role: 'contributor' },
      { role: 'viewer' },
      { role: 'administrator', verified: false },
    ]);
    await bill(s, '2026-12-04');
    await sweepBills(prisma, at('2026-12-01T20:59:00Z'));
    assert.equal(await count(s, 'bill_due_reminder'), 2, 'owner + verified admin');
    await sweepBills(prisma, at('2026-12-01T20:59:00Z'));
    assert.equal(await count(s, 'bill_due_reminder'), 2, 'dedupe');
    await sweepBills(prisma, at('2026-12-01T21:00:00Z'));
    assert.equal(await count(s, 'bill_due_reminder'), 2, 'due in 2 days');
    const recipients = (await events(s.h.id, 'bill_due_reminder')).map((e) => e.recipientUserId);
    assert.equal(recipients.length, 2);
    for (const k of ['contributor1', 'viewer2', 'administrator3'])
      assert.ok(!recipients.includes(s.members[k]!), `${k} must not be notified`);
    await sweepBills(prisma, at('2026-12-04T06:00:00Z'));
    assert.equal(await count(s, 'bill_due_reminder'), 4, 'due-day window');
  });

  test('paid/archived skipped, reversal restores eligibility, preference off, send-time recheck', async () => {
    const s = await house([{ role: 'administrator' }]);
    const paid = await bill(s, '2026-12-04');
    await bill(s, '2026-12-04', { archivedAt: new Date() });
    const tx = await expense(s, '2026-12-01', '100.00');
    const pay = await prisma.billPayment.create({
      data: {
        householdId: s.h.id,
        billId: paid.id,
        actorUserId: s.owner.id,
        amount: '100.00',
        paidDate: day('2026-12-01'),
        method: 'Cash',
        transactionId: tx.id,
      },
    });
    await sweepBills(prisma, at('2026-12-01T09:00:00Z'));
    assert.equal(await count(s, 'bill_due_reminder'), 0, 'paid + archived');
    await prisma.billPayment.update({ where: { id: pay.id }, data: { reversedAt: new Date() } });
    await prisma.notificationPreferences.create({
      data: { userId: s.members.administrator0!, billReminders: false },
    });
    await sweepBills(prisma, at('2026-12-01T09:00:00Z'));
    assert.equal(await count(s, 'bill_due_reminder'), 1, 'owner only');
    const ev = (await events(s.h.id, 'bill_due_reminder'))[0]!;
    await prisma.householdMember.updateMany({
      where: { householdId: s.h.id, userId: s.owner.id },
      data: { role: 'viewer' },
    });
    const p = new Capture();
    assert.equal(await dispatchOutboxEvent(deps(p, '2026-12-01T09:01:00Z'), ev.id), 'skipped');
    assert.equal(p.sent.length, 0);
    assert.equal(
      await prisma.notificationLog.count({ where: { outboxEventId: ev.id, status: 'skipped' } }),
      1,
    );
  });

  test('an eligible reminder is delivered once, plain text, ids-only payload', async () => {
    const s = await house();
    await bill(s, '2026-12-04');
    await sweepBills(prisma, at('2026-12-04T09:00:00Z'));
    const ev = (await events(s.h.id, 'bill_due_reminder'))[0]!;
    const p = new Capture();
    assert.equal(await dispatchOutboxEvent(deps(p, '2026-12-04T09:01:00Z'), ev.id), 'sent');
    assert.equal(await dispatchOutboxEvent(deps(p, '2026-12-04T09:02:00Z'), ev.id), 'not_pending');
    assert.equal(p.sent.length, 1);
    assert.match(p.sent[0]!.text, /Electricity/);
    assert.deepEqual(Object.keys(ev.payload as object).sort(), ['billId', 'dueDate', 'window']);
  });
});

describe('budget alerts', () => {
  test('80% then 100% once each; re-runs and re-crossing do not duplicate', async () => {
    const s = await house();
    const budget = await prisma.budget.create({
      data: {
        householdId: s.h.id,
        categoryId: s.cat.id,
        periodMonth: day('2026-12-01'),
        allocated: '100.00',
        createdByUserId: s.owner.id,
      },
    });
    const clock = at('2026-12-06T09:00:00Z');
    await expense(s, '2026-12-05', '79.99');
    assert.equal(await sweepBudgets(prisma, clock, s.h.id), 0, 'just under 80%');
    const t = await expense(s, '2026-12-05', '0.01');
    assert.equal(await sweepBudgets(prisma, clock, s.h.id), 1, 'exactly 80%');
    assert.equal(await sweepBudgets(prisma, clock, s.h.id), 0, 'dedupe');
    await expense(s, '2026-12-05', '20.00');
    assert.equal(await sweepBudgets(prisma, clock, s.h.id), 1, 'exactly 100%');
    await prisma.transaction.update({ where: { id: t.id }, data: { deletedAt: new Date() } });
    await expense(s, '2026-12-05', '0.01');
    assert.equal(await sweepBudgets(prisma, clock, s.h.id), 0, 'no repeat for same month');
    assert.equal((await events(s.h.id, 'budget_threshold_alert')).length, 2);
    assert.equal(await prisma.budgetAlertState.count({ where: { budgetId: budget.id } }), 2);
  });

  test('both thresholds crossed in one write enqueue two events', async () => {
    const s = await house();
    await prisma.budget.create({
      data: {
        householdId: s.h.id,
        categoryId: s.cat.id,
        periodMonth: day('2026-12-01'),
        allocated: '50.00',
        createdByUserId: s.owner.id,
      },
    });
    await expense(s, '2026-12-05', '60.00');
    assert.equal(await sweepBudgets(prisma, at('2026-12-06T09:00:00Z'), s.h.id), 2);
  });
});

describe('trial reminders', () => {
  test('3 days before and after the end go to the current owner once', async () => {
    const s = await house();
    await prisma.subscription.create({
      data: {
        householdId: s.h.id,
        trialStartedAt: new Date('2026-11-17T00:00:00Z'),
        trialEndsAt: new Date('2026-12-10T09:00:00Z'),
      },
    });
    const soon = async () => (await events(s.h.id, 'trial_ending_soon')).length;
    await sweepTrials(prisma, at('2026-12-07T09:00:00Z'));
    assert.equal(await soon(), 1);
    await sweepTrials(prisma, at('2026-12-07T09:00:00Z'));
    assert.equal(await soon(), 1, 'dedupe');
    await sweepTrials(prisma, at('2026-12-11T09:00:00Z'));
    const ended = await events(s.h.id, 'trial_ended');
    assert.equal(ended.length, 1);
    assert.equal(ended[0]!.recipientUserId, s.owner.id);
  });

  test('a long-expired trial is never mailed on first scan', async () => {
    const s = await house();
    await prisma.subscription.create({
      data: {
        householdId: s.h.id,
        trialStartedAt: new Date('2026-09-01T00:00:00Z'),
        trialEndsAt: new Date('2026-09-15T09:00:00Z'),
      },
    });
    await sweepTrials(prisma, at('2026-12-11T09:00:00Z'));
    assert.equal(await count(s, 'trial_ended'), 0);
  });

  test('owner change after enqueue: old owner skipped at send time, new owner notified once', async () => {
    const s = await house([{ role: 'administrator' }]);
    await prisma.subscription.create({
      data: {
        householdId: s.h.id,
        trialStartedAt: new Date('2026-11-17T00:00:00Z'),
        trialEndsAt: new Date('2026-12-10T09:00:00Z'),
      },
    });
    await sweepTrials(prisma, at('2026-12-07T09:00:00Z'));
    const old = (await events(s.h.id, 'trial_ending_soon'))[0]!;
    await prisma.household.update({
      where: { id: s.h.id },
      data: { ownerUserId: s.members.administrator0! },
    });
    const p = new Capture();
    assert.equal(await dispatchOutboxEvent(deps(p, '2026-12-07T09:01:00Z'), old.id), 'skipped');
    assert.equal(p.sent.length, 0);
    await sweepTrials(prisma, at('2026-12-07T09:02:00Z'));
    const recipients = (await events(s.h.id, 'trial_ending_soon')).map((e) => e.recipientUserId);
    assert.ok(recipients.includes(s.members.administrator0!));
    assert.equal(recipients.length, 2);
  });
});

class Flaky extends Capture {
  failTimes = 0;
  override async send(m: MailMessage) {
    if (this.failTimes > 0) {
      this.failTimes--;
      throw Object.assign(new Error('smtp://user:pass@host down'), { code: 'ECONNREFUSED' });
    }
    return super.send(m);
  }
}
async function welcome(s: House) {
  return prisma.outboxEvent.create({
    data: {
      type: 'email.welcome',
      recipientUserId: s.owner.id,
      householdId: s.h.id,
      payload: {},
      availableAt: new Date('2026-12-01T09:00:00Z'),
      dedupeKey: `t:${randomUUID()}`,
    },
  });
}

describe('delivery policy', () => {
  test('retries at +1m and +10m, then terminal failed; errors hold codes only', async () => {
    const s = await house();
    const ev = await welcome(s);
    const p = new Flaky();
    p.failTimes = 3;
    assert.equal(await dispatchOutboxEvent(deps(p, '2026-12-01T09:00:00Z'), ev.id), 'retry');
    assert.equal(
      (
        await prisma.outboxEvent.findUniqueOrThrow({ where: { id: ev.id } })
      ).availableAt.toISOString(),
      '2026-12-01T09:01:00.000Z',
    );
    assert.equal(
      await dispatchOutboxEvent(deps(p, '2026-12-01T09:00:30Z'), ev.id),
      'not_pending',
      'not due yet',
    );
    assert.equal(await dispatchOutboxEvent(deps(p, '2026-12-01T09:01:00Z'), ev.id), 'retry');
    assert.equal(
      (
        await prisma.outboxEvent.findUniqueOrThrow({ where: { id: ev.id } })
      ).availableAt.toISOString(),
      '2026-12-01T09:11:00.000Z',
    );
    assert.equal(await dispatchOutboxEvent(deps(p, '2026-12-01T09:11:00Z'), ev.id), 'failed');
    const done = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: ev.id } });
    assert.equal(done.status, 'failed');
    assert.equal(done.secretPayload, null);
    const logs = await prisma.notificationLog.findMany({ where: { outboxEventId: ev.id } });
    assert.ok(logs.some((l) => l.status === 'failed'));
    for (const l of logs) assert.ok(!/pass|smtp:/.test(l.error ?? ''), l.error ?? '');
    assert.equal(p.sent.length, 0);
    assert.equal(await dispatchOutboxEvent(deps(p, '2026-12-01T10:00:00Z'), ev.id), 'not_pending');
  });

  test('recovers after an outage: a later attempt sends once', async () => {
    const s = await house();
    const ev = await welcome(s);
    const p = new Flaky();
    p.failTimes = 1;
    assert.equal(await dispatchOutboxEvent(deps(p, '2026-12-01T09:00:00Z'), ev.id), 'retry');
    assert.equal(await dispatchOutboxEvent(deps(p, '2026-12-01T09:01:00Z'), ev.id), 'sent');
    assert.equal(p.sent.length, 1);
  });

  test('five concurrent dispatchers of one event send exactly once', async () => {
    const s = await house();
    const ev = await welcome(s);
    const p = new Capture();
    const out = await Promise.all(
      Array.from({ length: 5 }, () => dispatchOutboxEvent(deps(p, '2026-12-01T09:00:00Z'), ev.id)),
    );
    assert.equal(out.filter((o) => o === 'sent').length, 1, out.join());
    assert.equal(p.sent.length, 1);
  });

  test('concurrent sweeps create one reminder per recipient and logical event', async () => {
    const s = await house();
    await bill(s, '2026-12-04');
    await Promise.all(
      Array.from({ length: 4 }, () => sweepBills(prisma, at('2026-12-04T09:00:00Z'))),
    );
    assert.equal(await count(s, 'bill_due_reminder'), 1);
    const dupes = await prisma.$queryRaw<unknown[]>`
      SELECT dedupe_key FROM outbox_events WHERE dedupe_key IS NOT NULL GROUP BY dedupe_key HAVING count(*)>1`;
    assert.deepEqual(dupes, []);
  });

  test('a user in two households is notified per household and the user-level preference applies to both', async () => {
    const a = await house();
    const b = await house();
    await prisma.householdMember.create({
      data: { householdId: b.h.id, userId: a.owner.id, role: 'administrator' },
    });
    await bill(a, '2026-12-04');
    await bill(b, '2026-12-04');
    await sweepBills(prisma, at('2026-12-04T09:00:00Z'));
    const mine = (h: House) =>
      prisma.outboxEvent.count({
        where: {
          householdId: h.h.id,
          recipientUserId: a.owner.id,
          type: 'email.bill_due_reminder',
        },
      });
    assert.equal(await mine(a), 1);
    assert.equal(await mine(b), 1);
    await prisma.notificationPreferences.create({
      data: { userId: a.owner.id, billReminders: false },
    });
    const c = await house();
    await prisma.householdMember.create({
      data: { householdId: c.h.id, userId: a.owner.id, role: 'administrator' },
    });
    await bill(c, '2026-12-04');
    await sweepBills(prisma, at('2026-12-04T09:00:00Z'));
    assert.equal(await mine(c), 0, 'preference off applies in every household');
  });
});

test('expired suspensions end; indefinite and future ones stay', async () => {
  const make = async (suspendedUntil: Date | null) => {
    const u = await user();
    await prisma.user.update({
      where: { id: u.id },
      data: { status: 'disabled', suspendedUntil, suspensionReason: 'fixture' },
    });
    return u.id;
  };
  const past = await make(new Date('2026-01-01T00:00:00Z'));
  const future = await make(new Date('2027-01-01T00:00:00Z'));
  const forever = await make(null);
  await sweepSuspensions(prisma, at('2026-06-01T00:00:00Z'));
  const status = async (id: string) =>
    (await prisma.user.findUniqueOrThrow({ where: { id } })).status;
  assert.equal(await status(past), 'active');
  assert.equal(await status(future), 'disabled');
  assert.equal(await status(forever), 'disabled');
});
