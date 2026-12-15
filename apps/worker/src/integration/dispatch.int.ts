/* eslint-disable @typescript-eslint/no-explicit-any -- Mailpit JSON responses */
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { after, describe, test } from 'node:test';
import { loadEnv } from '@famfin/config';
import { createPrisma } from '@famfin/db';
import { seal, SmtpLocalProvider } from '@famfin/mail';
import type { MailMessage, MailProvider } from '@famfin/mail';
import { dispatchOutboxEvent, dueEventIds } from '../dispatch.js';
import type { DispatchDeps } from '../dispatch.js';

/** Requires real PostgreSQL and Mailpit (pnpm services:up). Fails, never skips, if they are down. */
const SECRET = 'otp-hmac-secret-for-tests-0123456789';
const env = loadEnv({
  ...process.env,
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: 'jwt-access-secret-for-tests-0123456789',
  REFRESH_TOKEN_PEPPER: 'refresh-pepper-for-tests-0123456789',
  OTP_HMAC_SECRET: SECRET,
});
const prisma = createPrisma(env.DATABASE_URL);
after(() => prisma.$disconnect());

class CapturingProvider implements MailProvider {
  readonly name = 'capture';
  sent: MailMessage[] = [];
  failTimes = 0;
  async send(m: MailMessage) {
    if (this.failTimes > 0) {
      this.failTimes--;
      throw Object.assign(new Error('boom: smtp://user:pass@host'), { code: 'ECONNREFUSED' });
    }
    this.sent.push(m);
    return { providerMessageId: `<${randomUUID()}@test>` };
  }
}

let nowMs = Date.now();
const deps = (provider: MailProvider): DispatchDeps => ({
  prisma,
  provider,
  now: () => new Date(nowMs),
  otpHmacSecret: SECRET,
  appBaseUrl: 'http://localhost:5173',
  from: 'notifications@famfin.app',
});

async function makeUser() {
  const email = `w.${randomUUID().slice(0, 8)}@example.test`;
  const user = await prisma.user.create({
    data: { email, passwordHash: 'x', fullName: 'W User', emailVerifiedAt: new Date() },
  });
  return { email, user };
}

async function makeOtpEvent(
  opts: { code?: string; expiresInMs?: number; consumed?: boolean } = {},
) {
  const { email, user } = await makeUser();
  const code = opts.code ?? '482913';
  const otpId = randomUUID();
  const eventId = randomUUID();
  const expiresAt = new Date(nowMs + (opts.expiresInMs ?? 600_000));
  await prisma.otpCode.create({
    data: {
      id: otpId,
      userId: user.id,
      purpose: 'signup',
      destination: email,
      codeDigest: createHmac('sha256', SECRET)
        .update(`${otpId}|signup|${email}|${code}`)
        .digest('hex'),
      expiresAt,
      consumedAt: opts.consumed ? new Date() : null,
    },
  });
  await prisma.outboxEvent.create({
    data: {
      id: eventId,
      type: 'email.otp_code',
      recipientUserId: user.id,
      payload: { to: email, otpId, purpose: 'signup', expiresInMinutes: 10 },
      secretPayload: new Uint8Array(seal(SECRET, { code }, eventId)),
      availableAt: new Date(nowMs),
      expiresAt,
      dedupeKey: `t:${eventId}`,
    },
  });
  return { eventId, email, code, otpId };
}

describe('outbox dispatch', () => {
  test('sends the OTP, wipes the sealed secret, logs a masked recipient and never the code', async () => {
    const p = new CapturingProvider();
    const { eventId, email, code } = await makeOtpEvent();
    assert.equal(await dispatchOutboxEvent(deps(p), eventId), 'sent');
    assert.equal(p.sent.length, 1);
    assert.equal(p.sent[0]!.to, email);
    assert.match(p.sent[0]!.text, new RegExp(code));
    const ev = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: eventId } });
    assert.equal(ev.status, 'sent');
    assert.equal(ev.secretPayload, null, 'secret wiped after delivery');
    const logs = await prisma.notificationLog.findMany({ where: { outboxEventId: eventId } });
    assert.equal(logs.length, 1);
    assert.equal(logs[0]!.status, 'sent');
    assert.ok(!JSON.stringify(logs).includes(code));
    assert.ok(!JSON.stringify(logs).includes(email), 'recipient is masked in the log');
    // Idempotent: a duplicate job for the same event sends nothing.
    assert.equal(await dispatchOutboxEvent(deps(p), eventId), 'not_pending');
    assert.equal(p.sent.length, 1);
  });

  test('expired events are never delivered (retries must not send stale codes)', async () => {
    const p = new CapturingProvider();
    const { eventId } = await makeOtpEvent({ expiresInMs: 1000 });
    nowMs += 5000;
    assert.equal(await dispatchOutboxEvent(deps(p), eventId), 'expired');
    assert.equal(p.sent.length, 0);
    const ev = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: eventId } });
    assert.equal(ev.status, 'expired');
    assert.equal(ev.secretPayload, null);
  });

  test('consumed or superseded codes are skipped', async () => {
    const p = new CapturingProvider();
    const used = await makeOtpEvent({ consumed: true });
    assert.equal(await dispatchOutboxEvent(deps(p), used.eventId), 'skipped');
    // Superseded: the OTP row now holds a different digest (resend replaced the code).
    const sup = await makeOtpEvent();
    await prisma.otpCode.update({ where: { id: sup.otpId }, data: { codeDigest: 'f'.repeat(64) } });
    assert.equal(await dispatchOutboxEvent(deps(p), sup.eventId), 'skipped');
    assert.equal(p.sent.length, 0);
  });

  test('provider failures back off 1m/10m then fail permanently; the error log has no secrets or URLs', async () => {
    const p = new CapturingProvider();
    p.failTimes = 99;
    const { eventId, code } = await makeOtpEvent({ expiresInMs: 6 * 3600_000 });
    const start = nowMs;
    assert.equal(await dispatchOutboxEvent(deps(p), eventId), 'retry');
    let ev = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: eventId } });
    assert.equal(ev.status, 'pending');
    assert.equal(ev.availableAt.getTime() - start, 60_000);
    assert.ok(ev.secretPayload, 'still sealed while retrying');

    // Not due yet → nothing happens.
    assert.equal(await dispatchOutboxEvent(deps(p), eventId), 'not_pending');
    nowMs += 60_000;
    assert.equal(await dispatchOutboxEvent(deps(p), eventId), 'retry');
    ev = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: eventId } });
    assert.equal(ev.availableAt.getTime() - nowMs, 600_000);
    nowMs += 600_000;
    assert.equal(await dispatchOutboxEvent(deps(p), eventId), 'failed');
    ev = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: eventId } });
    assert.equal(ev.status, 'failed');
    assert.equal(ev.secretPayload, null, 'secret wiped on permanent failure');
    const logs = await prisma.notificationLog.findMany({ where: { outboxEventId: eventId } });
    assert.equal(logs.length, 3);
    const text = JSON.stringify(logs) + String(ev.lastError);
    assert.ok(
      !text.includes('smtp://'),
      'provider error text (may hold URLs/credentials) is not stored',
    );
    assert.ok(!text.includes(code));
    assert.match(String(ev.lastError), /ECONNREFUSED/);
  });

  test('invitation emails are skipped when the invitation was revoked before sending', async () => {
    const p = new CapturingProvider();
    const { user } = await makeUser();
    const household = await prisma.household.create({ data: { name: 'H', ownerUserId: user.id } });
    const mk = async (revoked: boolean) => {
      const invId = randomUUID();
      const eventId = randomUUID();
      const to = `inv.${invId.slice(0, 6)}@example.test`;
      await prisma.invitation.create({
        data: {
          id: invId,
          householdId: household.id,
          invitedByUserId: user.id,
          email: to,
          role: 'viewer',
          tokenHash: `h-${invId}`,
          expiresAt: new Date(nowMs + 86_400_000),
          revokedAt: revoked ? new Date() : null,
        },
      });
      await prisma.outboxEvent.create({
        data: {
          id: eventId,
          type: 'email.member_invited',
          payload: {
            to,
            invitationId: invId,
            inviterName: 'Jane',
            householdName: 'H',
            expiresInDays: 7,
          },
          secretPayload: new Uint8Array(seal(SECRET, { token: 'tok_123' }, eventId)),
          availableAt: new Date(nowMs),
          expiresAt: new Date(nowMs + 86_400_000),
          dedupeKey: `t:${eventId}`,
        },
      });
      return eventId;
    };
    assert.equal(await dispatchOutboxEvent(deps(p), await mk(true)), 'skipped');
    assert.equal(p.sent.length, 0);
    assert.equal(await dispatchOutboxEvent(deps(p), await mk(false)), 'sent');
    assert.equal(p.sent.length, 1);
    assert.match(p.sent[0]!.text, /accept-invite\?token=tok_123/);
  });

  test('an undecryptable (poison) event fails permanently instead of looping forever', async () => {
    const p = new CapturingProvider();
    const { eventId } = await makeOtpEvent();
    await prisma.outboxEvent.update({
      where: { id: eventId },
      data: {
        secretPayload: new Uint8Array(
          seal('some-other-secret-0123456789abcdefgh', { code: '1' }, eventId),
        ),
      },
    });
    assert.equal(await dispatchOutboxEvent(deps(p), eventId), 'failed');
    const ev = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: eventId } });
    assert.equal(ev.status, 'failed');
    assert.equal(ev.secretPayload, null);
    assert.equal(ev.lastError, 'unseal_failed');
    assert.equal(p.sent.length, 0);
    assert.equal(await dispatchOutboxEvent(deps(p), eventId), 'not_pending');
  });

  test('a failed send never blocks other events (isolation)', async () => {
    const bad = new CapturingProvider();
    bad.failTimes = 1;
    const good = new CapturingProvider();
    const a = await makeOtpEvent();
    const b = await makeOtpEvent();
    assert.equal(await dispatchOutboxEvent(deps(bad), a.eventId), 'retry');
    assert.equal(await dispatchOutboxEvent(deps(good), b.eventId), 'sent');
  });
});

describe('real SMTP delivery to Mailpit', () => {
  test('an OTP email is delivered through the SMTP provider', async () => {
    const provider = new SmtpLocalProvider(env.SMTP_HOST, env.SMTP_PORT);
    const { eventId, email, code } = await makeOtpEvent({ code: '135790' });
    assert.equal(await dispatchOutboxEvent(deps(provider), eventId), 'sent');
    const mailpit = `http://127.0.0.1:${process.env.MAILPIT_UI_PORT ?? '8025'}`;
    const res = await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`);
    assert.equal(res.status, 200);
    const body: any = await res.json();
    assert.equal(body.messages.length, 1);
    const msg: any = await (await fetch(`${mailpit}/api/v1/message/${body.messages[0].ID}`)).json();
    assert.match(msg.Text, new RegExp(code));
    assert.equal(msg.From.Address, 'notifications@famfin.app');
  });
});

describe('due event selection priority', () => {
  async function backlogEvent(hoursAgo: number, type = 'email.test_backlog') {
    return prisma.outboxEvent.create({
      data: { type, availableAt: new Date(Date.now() - hoursAgo * 3_600_000) },
    });
  }

  test('a large older backlog never starves pending payment receipts, which are capped at ten, oldest first', async () => {
    // Earlier billing fixtures elsewhere in this suite can leave their own pending receipts
    // behind; remove them (and any notification_log children) so this test's counts are exact.
    const stale = await prisma.outboxEvent.findMany({
      where: { type: { in: ['email.payment_receipt', 'email.test_backlog'] }, status: 'pending' },
      select: { id: true },
    });
    await prisma.notificationLog.deleteMany({
      where: { outboxEventId: { in: stale.map((r) => r.id) } },
    });
    await prisma.outboxEvent.deleteMany({ where: { id: { in: stale.map((r) => r.id) } } });

    // More than the 50-id selection window, and all older than every receipt below.
    await Promise.all(Array.from({ length: 60 }, (_, i) => backlogEvent(400 - i)));
    const receipts = await Promise.all(
      Array.from({ length: 12 }, (_, i) => backlogEvent(12 - i, 'email.payment_receipt')),
    );
    const ids = await dueEventIds(prisma, new Date(), 50);

    const selected = receipts.filter((r) => ids.includes(r.id));
    assert.equal(selected.length, 10, 'receipts are capped at ten per selection cycle');
    const newestTwo = receipts.slice(-2).map((r) => r.id);
    for (const id of newestTwo)
      assert.ok(!ids.includes(id), 'the two newest receipts must lose to older ones, not win');
    assert.ok(
      selected.length === 10 && newestTwo.every((id) => !ids.includes(id)),
      'the oldest pending receipts are prioritized over newer ones',
    );
    // Leave no pending rows behind: they would otherwise starve a real dev worker's queue.
    await prisma.notificationLog.deleteMany({
      where: {
        outbox: {
          type: { in: ['email.payment_receipt', 'email.test_backlog'] },
          status: 'pending',
        },
      },
    });
    await prisma.outboxEvent.deleteMany({
      where: { type: { in: ['email.payment_receipt', 'email.test_backlog'] }, status: 'pending' },
    });
  });
});
