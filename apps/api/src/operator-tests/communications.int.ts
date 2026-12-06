import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { unsubscribeToken } from '@famfin/mail';
import { startApp, registerUser, PASSWORD } from '../integration/harness.js';
import type { Ctx, Browser } from '../integration/harness.js';

let ctx: Ctx, admin: Browser;
let founder: Awaited<ReturnType<typeof registerUser>>,
  customer: Awaited<ReturnType<typeof registerUser>>,
  other: Awaited<ReturnType<typeof registerUser>>;
before(async () => {
  const database = new URL(process.env.DATABASE_URL ?? 'postgresql://invalid/invalid');
  if (
    !['127.0.0.1', 'localhost'].includes(database.hostname) ||
    !/^\/famfin_admin_int_[a-z0-9_]+$/.test(database.pathname)
  )
    throw Error('Run against an isolated famfin_admin_int_* database.');
  ctx = await startApp({ EMAIL_PROVIDER: 'smtp-local', ENABLE_FAKE_PROVIDERS: 'true' });
  ctx.clock.set('2026-12-05T08:00:00Z');
  founder = await registerUser(ctx);
  customer = await registerUser(ctx);
  other = await registerUser(ctx);
  await ctx.db.platformOwner.upsert({
    where: { id: 1 },
    create: { id: 1, userId: founder.userId },
    update: { userId: founder.userId, revokedAt: null },
  });
  admin = ctx.browser();
  const challenge = await admin.call('POST', '/admin/auth/login', {
    csrf: true,
    body: { email: founder.email, password: PASSWORD },
  });
  assert.equal(challenge.status, 202);
  const verified = await admin.call('POST', '/admin/auth/verify', {
    csrf: true,
    body: {
      challengeId: challenge.body.challengeId,
      code: await ctx.readOtp(challenge.body.challengeId),
    },
  });
  assert.equal(verified.status, 200);
  admin.accessToken = verified.body.accessToken;
});
after(async () => {
  if (ctx) await ctx.close();
});
const createTicket = async () => {
  const result = await customer.b.call('POST', '/support/tickets', {
    body: { subject: 'Private test subject', body: 'Private initial content' },
  });
  assert.equal(result.status, 201);
  return result.body.id as string;
};
const draft = async (emailEnabled = false, startsAt = '2026-12-05T08:00:00Z') => {
  const result = await admin.call('POST', '/admin/announcements', {
    csrf: true,
    body: {
      title: 'Product news',
      body: 'Announcement text',
      emailEnabled,
      startsAt,
      expiresAt: '2026-12-10T08:00:00Z',
    },
  });
  assert.equal(result.status, 201);
  return result.body;
};
const preview = async (id: string) => {
  const p = await admin.call('POST', `/admin/announcements/${id}/preview`, {
    csrf: true,
    body: {},
  });
  assert.equal(p.status, 200);
  return p.body;
};
const publish = async (id: string, previewToken: string) =>
  admin.call('POST', `/admin/announcements/${id}/publish`, {
    csrf: true,
    body: { previewToken, confirmed: true },
  });

test('ticket detail and writes are isolated by customer, even within one household', async () => {
  const id = await createTicket();
  await ctx.db.householdMember.create({
    data: { householdId: customer.householdId!, userId: other.userId, role: 'administrator' },
  });
  assert.equal((await other.b.call('GET', `/support/tickets/${id}`)).status, 404);
  assert.equal(
    (await other.b.call('POST', `/support/tickets/${id}/messages`, { body: { body: 'intrusion' } }))
      .status,
    404,
  );
  assert.equal((await other.b.call('GET', '/support/tickets')).body.total, 0);
  assert.equal(
    (await customer.b.call('GET', `/support/tickets/${id}`)).body.messages.items[0].body,
    'Private initial content',
  );
});
test('support survives expiry, suspended household and no active household; unauthenticated requests are denied', async () => {
  await ctx.db.subscription.update({
    where: { householdId: customer.householdId! },
    data: {
      trialStartedAt: new Date('2026-01-01T00:00:00Z'),
      trialEndsAt: new Date('2026-01-31T00:00:00Z'),
    },
  });
  await ctx.db.household.update({
    where: { id: customer.householdId! },
    data: { suspendedAt: ctx.clock.now(), suspensionReason: 'Test restriction' },
  });
  const id = await createTicket();
  assert.equal(
    (
      await customer.b.call('POST', `/support/tickets/${id}/messages`, {
        body: { body: 'Still able to request support' },
      })
    ).status,
    201,
  );
  await ctx.db.refreshSession.updateMany({
    where: { userId: customer.userId },
    data: { activeHouseholdId: null },
  });
  assert.equal((await customer.b.call('GET', `/support/tickets/${id}`)).status, 200);
  assert.equal((await ctx.browser().call('GET', '/support/tickets')).status, 401);
});
test('founder reply awaits customer, resolved customer reply reopens; generic alerts and audit contain no content', async () => {
  const id = await createTicket();
  assert.equal((await admin.call('GET', `/admin/support/${id}`)).status, 200);
  assert.equal(
    (
      await admin.call('POST', `/admin/support/${id}/messages`, {
        csrf: true,
        body: { body: 'Private founder answer' },
      })
    ).body.status,
    'awaiting_customer',
  );
  assert.equal(
    (
      await admin.call('POST', `/admin/support/${id}/state`, {
        csrf: true,
        body: { status: 'resolved' },
      })
    ).body.status,
    'resolved',
  );
  assert.equal(
    (
      await customer.b.call('POST', `/support/tickets/${id}/messages`, {
        body: { body: 'Private followup' },
      })
    ).body.status,
    'open',
  );
  const events = await ctx.db.outboxEvent.findMany({
    where: { type: 'email.support_reply', payload: { path: ['ticketId'], equals: id } },
  });
  assert.equal(events.length, 3);
  assert.ok(!JSON.stringify(events).includes('Private'));
  const audits = await ctx.db.auditEvent.findMany({ where: { targetId: id } });
  assert.ok(audits.some((a) => a.action === 'admin.support.read'));
  assert.ok(!JSON.stringify(audits).includes('Private'));
});
test('support rejects mass assignment, attachments, empty messages, customer admin access and admin customer tokens', async () => {
  assert.equal(
    (
      await customer.b.call('POST', '/support/tickets', {
        body: { subject: 'S', body: 'B', userId: other.userId },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await customer.b.call('POST', '/support/tickets', {
        body: { subject: 'S', body: 'B', attachments: [] },
      })
    ).status,
    400,
  );
  assert.equal(
    (await customer.b.call('POST', '/support/tickets', { body: { subject: 'S', body: '  ' } }))
      .status,
    400,
  );
  assert.equal((await customer.b.call('GET', '/admin/support')).status, 401);
  assert.equal((await admin.call('GET', '/support/tickets')).status, 401);
});
test('publication requires confirmation of the current saved preview and trusted origin', async () => {
  const row = await draft(),
    p = await preview(row.id);
  assert.equal(
    (
      await admin.call('POST', `/admin/announcements/${row.id}/publish`, {
        body: { previewToken: p.previewToken, confirmed: true },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await admin.call('POST', `/admin/announcements/${row.id}/draft`, {
        csrf: true,
        body: {
          title: 'Changed',
          body: row.body,
          emailEnabled: false,
          startsAt: row.startsAt,
          expiresAt: row.expiresAt,
          version: row.version,
        },
      })
    ).status,
    200,
  );
  assert.equal((await publish(row.id, p.previewToken)).status, 409);
  assert.equal((await publish(row.id, (await preview(row.id)).previewToken)).status, 200);
  assert.equal((await publish(row.id, p.previewToken)).status, 409);
});
test('scheduled notices are hidden until start; dismissal is per user; cancellation and archive hide notices', async () => {
  const future = await draft(false, '2026-12-06T08:00:00Z');
  assert.equal((await publish(future.id, (await preview(future.id)).previewToken)).status, 200);
  const row = await draft();
  await publish(row.id, (await preview(row.id)).previewToken);
  const own = (await customer.b.call('GET', '/announcements')).body.items;
  assert.ok(own.some((n: { id: string }) => n.id === row.id));
  assert.ok(!own.some((n: { id: string }) => n.id === future.id));
  assert.equal((await customer.b.call('POST', `/announcements/${row.id}/dismiss`)).status, 200);
  assert.ok(
    !(await customer.b.call('GET', '/announcements')).body.items.some(
      (n: { id: string }) => n.id === row.id,
    ),
  );
  assert.ok(
    (await other.b.call('GET', '/announcements')).body.items.some(
      (n: { id: string }) => n.id === row.id,
    ),
  );
  assert.equal(
    (await admin.call('POST', `/admin/announcements/${row.id}/cancel`, { csrf: true, body: {} }))
      .status,
    200,
  );
  assert.ok(
    !(await other.b.call('GET', '/announcements')).body.items.some(
      (n: { id: string }) => n.id === row.id,
    ),
  );
  assert.equal(
    (await admin.call('POST', `/admin/announcements/${row.id}/archive`, { csrf: true, body: {} }))
      .status,
    200,
  );
});
test('email campaign freezes content and opt-in audience; unsubscribe is signed, idempotent and product-only', async () => {
  assert.equal(
    (await other.b.call('PATCH', '/notifications/preferences', { body: { productUpdates: true } }))
      .status,
    200,
  );
  const row = await draft(true);
  await publish(row.id, (await preview(row.id)).previewToken);
  const recipients = await ctx.db.campaignRecipient.findMany({ where: { campaignId: row.id } });
  assert.ok(recipients.some((r) => r.userId === other.userId));
  assert.ok(!recipients.some((r) => r.userId === customer.userId));
  const campaign = await ctx.db.announcementCampaign.findUniqueOrThrow({ where: { id: row.id } });
  assert.equal(campaign.body, row.body);
  await assert.rejects(
    ctx.db.announcementCampaign.update({ where: { id: row.id }, data: { body: 'Altered' } }),
    /immutable/,
  );
  await assert.rejects(
    ctx.db.campaignRecipient.create({ data: { campaignId: row.id, userId: customer.userId } }),
    /published audience/,
  );
  const token = unsubscribeToken(ctx.env.REFRESH_TOKEN_PEPPER, other.userId, row.id),
    b = ctx.browser();
  assert.equal(
    (
      await b.call('POST', '/announcements/unsubscribe', {
        body: { userId: other.userId, campaignId: row.id, token: '0'.repeat(64) },
      })
    ).status,
    400,
  );
  for (let i = 0; i < 2; i++)
    assert.equal(
      (
        await b.call('POST', '/announcements/unsubscribe', {
          body: { userId: other.userId, campaignId: row.id, token },
        })
      ).status,
      200,
    );
  const prefs = (await other.b.call('GET', '/notifications/preferences')).body;
  assert.equal(prefs.productUpdates, false);
  assert.equal(prefs.billingEmails, true);
  assert.equal(prefs.billReminders, true);
});
test('draft schedules, pagination, stale versions and expired preview are rejected', async () => {
  assert.equal((await admin.call('GET', '/admin/announcements?limit=101')).status, 400);
  assert.equal((await customer.b.call('GET', '/support/tickets?limit=101')).status, 400);
  const row = await draft();
  assert.equal(
    (
      await admin.call('POST', `/admin/announcements/${row.id}/draft`, {
        csrf: true,
        body: {
          title: row.title,
          body: row.body,
          emailEnabled: false,
          startsAt: row.startsAt,
          expiresAt: row.expiresAt,
          version: row.version + 1,
        },
      })
    ).status,
    409,
  );
  const p = await preview(row.id);
  ctx.clock.advanceMinutes(11);
  assert.equal((await publish(row.id, p.previewToken)).status, 403); // Reauthentication expires before preview does.
  assert.equal(
    (
      await admin.call('POST', '/admin/auth/reauthenticate', {
        csrf: true,
        body: { password: PASSWORD },
      })
    ).status,
    200,
  );
  assert.equal((await publish(row.id, p.previewToken)).status, 409);
});
