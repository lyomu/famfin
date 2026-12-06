import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { loadEnv } from '@famfin/config';
import { createPrisma } from '@famfin/db';
import type { MailMessage, MailProvider } from '@famfin/mail';
import { sweepCampaigns } from '../campaigns.js';
import { dispatchOutboxEvent } from '../dispatch.js';
import type { DispatchDeps } from '../dispatch.js';

const database = new URL(process.env.DATABASE_URL ?? 'postgresql://invalid/invalid');
if (
  !['127.0.0.1', 'localhost'].includes(database.hostname) ||
  !/^\/famfin_admin_int_[a-z0-9_]+$/.test(database.pathname)
)
  throw Error('Run campaigns tests against an isolated famfin_admin_int_* database.');
const env = loadEnv({
  ...process.env,
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: 'jwt-access-secret-for-tests-0123456789',
  REFRESH_TOKEN_PEPPER: 'refresh-pepper-for-tests-0123456789',
  OTP_HMAC_SECRET: 'otp-hmac-secret-for-tests-0123456789',
});
const prisma = createPrisma(env.DATABASE_URL);
after(() => prisma.$disconnect());
const now = new Date('2026-12-05T12:00:00Z');
class Capture implements MailProvider {
  readonly name = 'capture';
  sent: MailMessage[] = [];
  fails = false;
  async send(message: MailMessage) {
    if (this.fails) throw new Error('provider temporarily unavailable');
    this.sent.push(message);
    return { providerMessageId: randomUUID() };
  }
}
const deps = (provider: MailProvider, at = now): DispatchDeps => ({
  prisma,
  provider,
  now: () => at,
  otpHmacSecret: env.OTP_HMAC_SECRET,
  unsubscribePepper: env.REFRESH_TOKEN_PEPPER,
  appBaseUrl: 'http://localhost:5173',
  from: 'notifications@example.test',
});
async function fixture(count = 1, start = now) {
  const ids = Array.from({ length: count }, () => randomUUID());
  await prisma.user.createMany({
    data: ids.map((id) => ({
      id,
      email: `${id}@example.test`,
      fullName: 'Campaign test',
      passwordHash: 'unused',
      emailVerifiedAt: now,
    })),
  });
  await prisma.notificationPreferences.createMany({
    data: ids.map((userId) => ({ userId, productUpdates: true })),
  });
  const announcement = await prisma.$transaction(async (tx) => {
    const a = await tx.announcement.create({
      data: {
        createdBy: ids[0]!,
        title: 'Immutable subject',
        body: 'Immutable plain text',
        emailEnabled: true,
        startsAt: start,
        expiresAt: new Date('2026-12-10T12:00:00Z'),
        campaign: { create: { title: 'Immutable subject', body: 'Immutable plain text' } },
      },
    });
    await tx.campaignRecipient.createMany({
      data: ids.map((userId) => ({ campaignId: a.id, userId })),
    });
    await tx.announcement.update({
      where: { id: a.id },
      data: { status: 'published', publishedAt: now },
    });
    return a;
  });
  return { announcement, ids };
}
async function events(id: string) {
  return prisma.outboxEvent.findMany({
    where: { type: 'email.product_announcement', payload: { path: ['campaignId'], equals: id } },
  });
}
async function finish(id: string) {
  await prisma.announcement.update({ where: { id }, data: { status: 'archived' } });
}

test('campaign fan-out is bounded, restart safe and deduplicated under concurrent sweeps', async () => {
  const f = await fixture(105);
  assert.equal(await sweepCampaigns(prisma, now), 100);
  assert.equal((await events(f.announcement.id)).length, 100);
  await Promise.all(Array.from({ length: 4 }, () => sweepCampaigns(prisma, now)));
  const queued = await events(f.announcement.id);
  assert.equal(queued.length, 105);
  assert.equal(new Set(queued.map((e) => e.dedupeKey)).size, 105);
  assert.equal(await sweepCampaigns(prisma, now), 0);
  await finish(f.announcement.id);
});
test('scheduled campaigns wait until the boundary, expiry and production block fan-out', async () => {
  const f = await fixture(1, new Date('2026-12-06T12:00:00Z'));
  assert.equal(await sweepCampaigns(prisma, now), 0);
  assert.equal(await sweepCampaigns(prisma, new Date('2026-12-06T12:00:00Z'), true), 0);
  assert.equal(await sweepCampaigns(prisma, new Date('2026-12-06T12:00:00Z')), 1);
  const p = new Capture(),
    [ev] = await events(f.announcement.id);
  assert.equal(
    await dispatchOutboxEvent(deps(p, new Date('2026-12-10T12:00:00Z')), ev!.id),
    'expired',
  );
  assert.equal(p.sent.length, 0);
  await finish(f.announcement.id);
});
test('send-time consent, verification and active-account checks skip ineligible recipients', async () => {
  const f = await fixture(4);
  await sweepCampaigns(prisma, now);
  await prisma.notificationPreferences.update({
    where: { userId: f.ids[0]! },
    data: { productUpdates: false },
  });
  await prisma.user.update({ where: { id: f.ids[1]! }, data: { emailVerifiedAt: null } });
  await prisma.user.update({ where: { id: f.ids[2]! }, data: { status: 'disabled' } });
  const p = new Capture();
  for (const ev of await events(f.announcement.id)) await dispatchOutboxEvent(deps(p), ev.id);
  assert.equal(p.sent.length, 1);
  assert.equal(p.sent[0]!.to, `${f.ids[3]}@example.test`);
  assert.equal(p.sent[0]!.subject, 'Immutable subject');
  assert.ok(p.sent[0]!.text.includes('/unsubscribe#'));
  await finish(f.announcement.id);
});
test('five simultaneous dispatchers deliver a campaign recipient once', async () => {
  const f = await fixture();
  await sweepCampaigns(prisma, now);
  const [ev] = await events(f.announcement.id),
    p = new Capture();
  const outcomes = await Promise.all(
    Array.from({ length: 5 }, () => dispatchOutboxEvent(deps(p), ev!.id)),
  );
  assert.equal(outcomes.filter((o) => o === 'sent').length, 1);
  assert.equal(p.sent.length, 1);
  await finish(f.announcement.id);
});
test('provider retry rechecks consent and cancellation stops queued and unqueued recipients', async () => {
  const f = await fixture(102);
  await sweepCampaigns(prisma, now);
  const [ev] = await events(f.announcement.id),
    p = new Capture();
  p.fails = true;
  assert.equal(await dispatchOutboxEvent(deps(p), ev!.id), 'retry');
  const retry = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: ev!.id } });
  assert.equal(retry.attempts, 1);
  assert.equal(retry.availableAt.getTime(), now.getTime() + 60_000);
  await prisma.announcement.update({
    where: { id: f.announcement.id },
    data: { status: 'canceled' },
  });
  p.fails = false;
  assert.equal(await sweepCampaigns(prisma, now), 0);
  assert.equal(
    await dispatchOutboxEvent(deps(p, new Date(now.getTime() + 60_000)), ev!.id),
    'skipped',
  );
  assert.equal(p.sent.length, 0);
  assert.equal((await events(f.announcement.id)).length, 100);
});
test('cancellation waits for an in-flight send and stops the next one after it commits', async () => {
  const f = await fixture(2);
  await sweepCampaigns(prisma, now);
  const ev = await events(f.announcement.id);
  let entered!: () => void, release!: () => void;
  const started = new Promise<void>((r) => {
      entered = r;
    }),
    gate = new Promise<void>((r) => {
      release = r;
    });
  const p: MailProvider = {
    name: 'blocking',
    async send() {
      entered();
      await gate;
      return { providerMessageId: randomUUID() };
    },
  };
  const sending = dispatchOutboxEvent(deps(p), ev[0]!.id);
  await started;
  const cancel = prisma.announcement.update({
    where: { id: f.announcement.id },
    data: { status: 'canceled' },
  });
  // Awaiting the SQL operation is deliberately concurrent with provider completion.
  const cancellation = Promise.resolve(cancel);
  release();
  assert.equal(await sending, 'sent');
  await cancellation;
  const capture = new Capture();
  assert.equal(await dispatchOutboxEvent(deps(capture), ev[1]!.id), 'skipped');
  assert.equal(capture.sent.length, 0);
});
test('retry succeeds once after provider recovery and production sends are refused', async () => {
  const f = await fixture(2);
  await sweepCampaigns(prisma, now);
  const ev = await events(f.announcement.id),
    p = new Capture();
  p.fails = true;
  assert.equal(await dispatchOutboxEvent(deps(p), ev[0]!.id), 'retry');
  p.fails = false;
  assert.equal(
    await dispatchOutboxEvent(deps(p, new Date(now.getTime() + 60_000)), ev[0]!.id),
    'sent',
  );
  assert.equal(
    await dispatchOutboxEvent(deps(p, new Date(now.getTime() + 60_000)), ev[0]!.id),
    'not_pending',
  );
  assert.equal(await dispatchOutboxEvent({ ...deps(p), production: true }, ev[1]!.id), 'skipped');
  assert.equal(p.sent.length, 1);
  await finish(f.announcement.id);
});
test('generic support mail validates ticket ownership and contains no thread content', async () => {
  const f = await fixture(2);
  const ticket = await prisma.supportTicket.create({
    data: { userId: f.ids[0]!, subject: 'PRIVATE SUBJECT' },
  });
  const message = await prisma.supportMessage.create({
    data: {
      ticketId: ticket.id,
      authorUserId: f.ids[1]!,
      authorKind: 'founder',
      body: 'PRIVATE RESPONSE',
    },
  });
  const p = new Capture();
  for (const userId of f.ids) {
    const ev = await prisma.outboxEvent.create({
      data: {
        type: 'email.support_reply',
        recipientUserId: userId,
        availableAt: now,
        payload: { ticketId: ticket.id, messageId: message.id, audience: 'customer' },
      },
    });
    await dispatchOutboxEvent(deps(p), ev.id);
  }
  assert.equal(p.sent.length, 1);
  assert.ok(p.sent[0]!.text.includes(`/support?ticket=${ticket.id}`));
  assert.ok(!JSON.stringify(p.sent).includes('PRIVATE'));
  await finish(f.announcement.id);
});
test('retry rechecks revoked product consent even after an operator resets a failed send', async () => {
  const f = await fixture();
  await sweepCampaigns(prisma, now);
  const [event] = await events(f.announcement.id),
    provider = new Capture();
  provider.fails = true;
  assert.equal(await dispatchOutboxEvent(deps(provider), event!.id), 'retry');
  await prisma.notificationPreferences.update({
    where: { userId: f.ids[0]! },
    data: { productUpdates: false },
  });
  provider.fails = false;
  const later = new Date(now.getTime() + 60_000);
  assert.equal(await dispatchOutboxEvent(deps(provider, later), event!.id), 'skipped');
  await prisma.outboxEvent.update({
    where: { id: event!.id },
    data: { status: 'pending', attempts: 0, availableAt: later },
  });
  assert.equal(await dispatchOutboxEvent(deps(provider, later), event!.id), 'skipped');
  assert.equal(provider.sent.length, 0);
  await finish(f.announcement.id);
});
