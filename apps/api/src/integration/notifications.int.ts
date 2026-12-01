/* eslint-disable @typescript-eslint/no-explicit-any -- parsing arbitrary JSON bodies in tests */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { registerUser, startApp } from './harness.js';
import type { Ctx } from './harness.js';
import { household } from './finance-helpers.js';

/** Requires real PostgreSQL + Redis (pnpm services:up), DATABASE_URL and REDIS_URL exported. */
let ctx: Ctx;
before(async () => {
  ctx = await startApp({ SWAGGER_ENABLED: 'true' });
  ctx.clock.set('2026-12-01T09:00:00Z');
});
after(async () => {
  await ctx.close();
});

const DEFAULTS = {
  billReminders: true,
  budgetAlerts: true,
  billingEmails: true,
  productUpdates: false,
};

describe('notification preferences', () => {
  test('defaults without a row; patch is own-row only; unknown/typed fields 400; billing cannot be disabled', async () => {
    const a = await registerUser(ctx);
    const b = await registerUser(ctx);
    assert.deepEqual((await a.b.call('GET', '/notifications/preferences')).body, DEFAULTS);
    const patched = await a.b.call('PATCH', '/notifications/preferences', {
      body: { billReminders: false, productUpdates: true },
    });
    assert.equal(patched.status, 200, JSON.stringify(patched.body));
    assert.deepEqual(patched.body, { ...DEFAULTS, billReminders: false, productUpdates: true });
    assert.deepEqual((await b.b.call('GET', '/notifications/preferences')).body, DEFAULTS);
    assert.equal(
      (await a.b.call('PATCH', '/notifications/preferences', { body: { userId: b.userId } }))
        .status,
      400,
    );
    assert.equal(
      (await a.b.call('PATCH', '/notifications/preferences', { body: { budgetAlerts: 'no' } }))
        .status,
      400,
    );
    const mand = await a.b.call('PATCH', '/notifications/preferences', {
      body: { billingEmails: false },
    });
    assert.equal(mand.status, 422);
    assert.equal(mand.body.code, 'mandatory_notification');
    assert.equal(
      (await a.b.call('PATCH', '/notifications/preferences', { body: { billingEmails: true } }))
        .status,
      200,
    );
    // DB CHECK backstops raw writes
    await assert.rejects(
      ctx.db
        .$executeRaw`UPDATE notification_preferences SET billing_emails=false WHERE user_id=${a.userId}::uuid`,
    );
    assert.equal((await ctx.browser().call('GET', '/notifications/preferences')).status, 401);
    // audit holds field names only
    const audits = await ctx.db.$queryRaw<{ m: string }[]>`
      SELECT metadata::text m FROM audit_events WHERE actor_user_id=${a.userId}::uuid AND action ILIKE '%preference%'`;
    assert.ok(audits.length > 0);
    assert.ok(
      audits.every((x) => !/true|false/.test(x.m)),
      audits.map((x) => x.m).join('\n'),
    );
  });

  test('works when the household subscription is expired', async () => {
    const o = await registerUser(ctx);
    await ctx.db.subscription.update({
      where: { householdId: o.householdId! },
      data: { status: 'expired' },
    });
    assert.equal((await o.b.call('GET', '/notifications/preferences')).status, 200);
    assert.equal(
      (await o.b.call('PATCH', '/notifications/preferences', { body: { budgetAlerts: false } }))
        .status,
      200,
    );
  });
});

describe('profile and household rename', () => {
  test('PATCH /users/me trims, validates, returns the safe shape and touches only the caller', async () => {
    const a = await registerUser(ctx);
    const b = await registerUser(ctx);
    const r = await a.b.call('PATCH', '/users/me', { body: { fullName: '  Jane Nalianya  ' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.fullName, 'Jane Nalianya');
    assert.deepEqual(Object.keys(r.body).sort(), ['email', 'emailVerifiedAt', 'fullName', 'id']);
    assert.equal(
      (await ctx.db.user.findUniqueOrThrow({ where: { id: b.userId } })).fullName,
      'Test User',
    );
    for (const body of [
      {},
      { fullName: '' },
      { fullName: 'x'.repeat(101) },
      { fullName: 'a', role: 'x' },
    ])
      assert.equal((await a.b.call('PATCH', '/users/me', { body })).status, 400);
    assert.equal(
      (await ctx.browser().call('PATCH', '/users/me', { body: { fullName: 'x' } })).status,
      401,
    );
  });

  test('GET /users/me/export.json is limited to the authenticated user and carries no secrets', async () => {
    const a = await registerUser(ctx);
    const b = await registerUser(ctx);
    const r = await a.b.call('GET', '/users/me/export.json');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.body.profile.id, a.userId);
    assert.equal(r.body.memberships.length, 1);
    assert.equal(r.body.memberships[0].householdId, a.householdId);
    assert.equal(r.body.memberships[0].role, 'owner');
    const text = JSON.stringify(r.body);
    // Never the other user's data, and never a secret/hash/token field under any casing.
    assert.ok(!text.includes(b.userId));
    assert.ok(!/passwordHash|password_hash|refreshToken|accessToken|secret|otp/i.test(text));
    assert.equal((await ctx.browser().call('GET', '/users/me/export.json')).status, 401);
    const audits = await ctx.db.$queryRaw<{ m: string }[]>`
      SELECT metadata::text m FROM audit_events WHERE actor_user_id=${a.userId}::uuid AND action='user.export'`;
    assert.equal(audits.length, 1);
  });

  test('PATCH /household: owner/admin only; 402 when past_due; audit without the name', async () => {
    const h = await household(ctx);
    const rename = (m: { b: any }, name: string) =>
      m.b.call('PATCH', '/household', { body: { name } });
    assert.equal((await rename(h.owner, 'Renamed House')).status, 200);
    assert.equal((await rename(h.admin, 'Admin Rename')).status, 200);
    assert.equal((await rename(h.contributor, 'x')).status, 403);
    assert.equal((await rename(h.viewer, 'x')).status, 403);
    assert.equal((await rename(h.owner, '')).status, 400);
    const now = ctx.clock.now();
    await ctx.db.subscription.update({
      where: { householdId: h.householdId },
      data: {
        status: 'active',
        planCode: 'monthly',
        currentPeriodStart: new Date(now.getTime() - 30 * 86_400_000),
        currentPeriodEnd: new Date(now.getTime() - 86_400_000),
      },
    });
    assert.equal((await rename(h.owner, 'Late')).status, 402);
    const audits = await ctx.db.$queryRaw<{ m: string }[]>`
      SELECT metadata::text m FROM audit_events WHERE household_id=${h.householdId}::uuid`;
    assert.ok(audits.every((x) => !/Renamed House|Admin Rename/.test(x.m)));
  });
});

describe('signup emails', () => {
  test('owner signup enqueues trial_started then welcome once verified; invitees get no trial_started', async () => {
    const o = await registerUser(ctx);
    const types = async (id: string) =>
      (await ctx.db.outboxEvent.findMany({ where: { recipientUserId: id } })).map((e) => e.type);
    const ownerTypes = await types(o.userId);
    assert.equal(
      ownerTypes.filter((t) => t === 'email.trial_started').length,
      1,
      ownerTypes.join(),
    );
    assert.equal(ownerTypes.filter((t) => t === 'email.welcome').length, 1, ownerTypes.join());
    const h = await household(ctx);
    const admin = await types(h.admin.userId);
    assert.ok(!admin.includes('email.trial_started'), 'invitee must not get trial_started');
    // payloads carry no secrets
    const evs = await ctx.db.outboxEvent.findMany({
      where: { recipientUserId: o.userId, type: { in: ['email.welcome', 'email.trial_started'] } },
    });
    for (const e of evs) assert.ok(!/code|token|password/i.test(JSON.stringify(e.payload)));
  });
});

describe('data integrity', () => {
  test('SQL probes return nothing', async () => {
    const q = async (rows: Promise<unknown[]>, l: string) => assert.deepEqual(await rows, [], l);
    await q(
      ctx.db
        .$queryRaw`SELECT dedupe_key FROM outbox_events WHERE dedupe_key IS NOT NULL GROUP BY dedupe_key HAVING count(*)>1`,
      'dedupe keys',
    );
    await q(
      ctx.db.$queryRaw`SELECT user_id FROM notification_preferences WHERE billing_emails=false`,
      'billing_emails',
    );
    await q(
      ctx.db
        .$queryRaw`SELECT s.id FROM budget_alert_state s JOIN budgets b ON b.id=s.budget_id WHERE b.household_id<>s.household_id`,
      'cross-tenant alert state',
    );
  });
});
