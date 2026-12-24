import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { CryptoService } from '../common/crypto.service.js';
import { RedisService } from '../common/redis.service.js';
import { randomUUID } from 'node:crypto';
import { startApp, registerUser, PASSWORD } from '../integration/harness.js';
import type { Ctx, Browser } from '../integration/harness.js';

async function registered() {
  const user = await registerUser(ctx);
  assert.ok(user.householdId);
  return { ...user, householdId: user.householdId };
}
let ctx: Ctx,
  founder: Awaited<ReturnType<typeof registered>>,
  customer: Awaited<ReturnType<typeof registered>>;
before(async () => {
  // Use an isolated migrated database: the singleton founder grant must never replace a real grant.
  const database = new URL(process.env.DATABASE_URL ?? 'postgresql://invalid/invalid');
  if (
    !['127.0.0.1', 'localhost'].includes(database.hostname) ||
    !/^\/famfin_admin_int_[a-z0-9_]+$/.test(database.pathname)
  )
    throw Error('Run against an isolated famfin_admin_int_* database.');
  ctx = await startApp({
    BILLING_PROVIDER: 'fake',
    ENABLE_FAKE_PROVIDERS: 'true',
    EMAIL_PROVIDER: 'smtp-local',
  });
  ctx.clock.set('2026-12-04T08:00:00Z');
  founder = await registered();
  customer = await registered();
  await ctx.db.platformOwner.upsert({
    where: { id: 1 },
    create: { id: 1, userId: founder.userId },
    update: { userId: founder.userId, revokedAt: null },
  });
});
after(async () => {
  if (ctx) await ctx.close();
});
beforeEach(async () => {
  // Independent cases each receive a fresh account limiter; the production limit is unchanged.
  const redis = ctx.app.get(RedisService),
    crypto = ctx.app.get(CryptoService);
  await redis.client.del(redis.key('rl', 'admin-login', crypto.sha256(founder.email)));
});
async function login(): Promise<Browser> {
  const b = ctx.browser();
  const challenge = await b.call('POST', '/admin/auth/login', {
    csrf: true,
    body: { email: founder.email, password: PASSWORD },
  });
  assert.equal(challenge.status, 202);
  const verified = await b.call('POST', '/admin/auth/verify', {
    csrf: true,
    body: {
      challengeId: challenge.body.challengeId,
      code: await ctx.readOtp(challenge.body.challengeId),
    },
  });
  assert.equal(verified.status, 200);
  b.accessToken = verified.body.accessToken;
  return b;
}
async function action(
  b: Browser,
  resource: string,
  id: string,
  name: string,
  extra: Record<string, string> = {},
) {
  return b.call('POST', `/admin/${resource}/${id}/actions`, {
    csrf: true,
    body: { action: name, reason: 'Integration fixture operation', ...extra },
  });
}
test('founder grant is separate from household roles; admin OTP cannot enter customer auth', async () => {
  assert.equal((await founder.b.call('GET', '/admin/overview')).status, 401);
  assert.equal(
    (
      await customer.b.call('POST', '/admin/auth/login', {
        csrf: true,
        body: { email: customer.email, password: PASSWORD },
      })
    ).status,
    401,
  );
  const b = ctx.browser();
  assert.equal(
    (
      await b.call('POST', '/admin/auth/login', {
        body: { email: founder.email, password: PASSWORD },
      })
    ).status,
    403,
  );
  const challenge = await b.call('POST', '/admin/auth/login', {
    csrf: true,
    body: { email: founder.email, password: PASSWORD },
  });
  const code = await ctx.readOtp(challenge.body.challengeId);
  assert.equal(
    (
      await b.call('POST', '/auth/otp/verify', {
        body: { challengeId: challenge.body.challengeId, code },
      })
    ).status,
    422,
  );
  const session = await b.call('POST', '/admin/auth/verify', {
    csrf: true,
    body: { challengeId: challenge.body.challengeId, code },
  });
  assert.equal(session.status, 200);
  b.accessToken = session.body.accessToken;
  assert.equal((await b.call('GET', '/admin/overview')).status, 200);
  assert.equal((await b.call('GET', '/transactions')).status, 401);
  assert.equal((await b.call('GET', '/users/me')).status, 401);
  assert.equal(
    (
      await b.call('POST', '/admin/auth/verify', {
        csrf: true,
        body: { challengeId: challenge.body.challengeId, code },
      })
    ).status,
    422,
  );
  assert.match(session.headers.get('set-cookie') ?? '', /famfin_admin_rt=.*HttpOnly/i);
  assert.match(session.headers.get('set-cookie') ?? '', /Path=\/api\/v1\/admin\/auth/);
});
test('metadata allowlists exclude finance, auth secrets and audit financial payloads', async () => {
  const b = await login();
  await ctx.db.auditEvent.create({
    data: {
      action: 'transaction.created',
      outcome: 'success',
      householdId: customer.householdId,
      metadata: { secretFinancialDescription: 'PRIVATE_FINANCE_SENTINEL' },
    },
  });
  for (const resource of [
    'users',
    'households',
    'subscriptions',
    'invoices',
    'payments',
    'emails',
    'privacy',
    'holds',
    'audit',
  ]) {
    const r = await b.call('GET', `/admin/${resource}?limit=1`);
    assert.equal(r.status, 200, resource);
    assert.ok(r.body.items.length <= 1);
    const json = JSON.stringify(r.body);
    for (const forbidden of [
      'PRIVATE_FINANCE_SENTINEL',
      'passwordHash',
      'codeDigest',
      'secretPayload',
      'tokenHash',
      'monthlyContribution',
      'billingPhone',
    ])
      assert.ok(!json.includes(forbidden), `${resource} excludes ${forbidden}`);
  }
  assert.equal((await b.call('GET', '/admin/users?limit=101')).status, 400);
  assert.equal((await b.call('GET', '/admin/transactions')).status, 400);
  const detail = await b.call('GET', `/admin/users/${customer.userId}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.related[0].items[0].role, 'owner');
});
test('user suspension and revocation take effect immediately; founder self-lockout is denied', async () => {
  const b = await login();
  assert.equal((await action(b, 'users', founder.userId, 'suspend')).status, 403);
  assert.equal((await action(b, 'users', customer.userId, 'suspend')).status, 202);
  assert.equal((await customer.b.call('GET', '/users/me')).status, 401);
  assert.equal((await action(b, 'users', customer.userId, 'reactivate')).status, 202);
  assert.equal(
    (await customer.b.call('GET', '/users/me')).status,
    401,
    'reactivation never restores revoked sessions',
  );
});
test('household suspension blocks finance but preserves personal, billing and owner export access', async () => {
  const user = await registered(),
    b = await login();
  assert.equal((await action(b, 'households', user.householdId, 'suspend')).status, 202);
  assert.equal((await user.b.call('GET', '/transactions')).status, 403);
  assert.equal((await user.b.call('GET', '/users/me')).status, 200);
  assert.equal((await user.b.call('GET', '/billing/status')).status, 200);
  assert.equal((await user.b.call('GET', '/reports/export.json')).status, 200);
  assert.equal((await action(b, 'households', user.householdId, 'reactivate')).status, 202);
  assert.equal((await user.b.call('GET', '/transactions')).status, 200);
});
test('recent password reauthentication and idle/absolute limits are enforced server-side', async () => {
  const b = await login();
  ctx.clock.advanceMinutes(6);
  assert.equal(
    (await action(b, 'users', customer.userId, 'revoke_sessions')).body.code,
    'reauthentication_required',
  );
  assert.equal(
    (
      await b.call('POST', '/admin/auth/reauthenticate', {
        csrf: true,
        body: { password: 'incorrect' },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await b.call('POST', '/admin/auth/reauthenticate', {
        csrf: true,
        body: { password: PASSWORD },
      })
    ).status,
    200,
  );
  assert.equal((await action(b, 'users', customer.userId, 'revoke_sessions')).status, 202);
  ctx.clock.advanceMinutes(31);
  assert.equal((await b.call('POST', '/admin/auth/refresh', { csrf: true })).status, 401);
  const absolute = await login();
  for (let i = 0; i < 32; i++) {
    ctx.clock.advanceMinutes(14);
    const r = await absolute.call('POST', '/admin/auth/refresh', { csrf: true });
    assert.equal(r.status, 200);
    absolute.accessToken = r.body.accessToken;
  }
  ctx.clock.advanceMinutes(14);
  const renewed = await absolute.call('POST', '/admin/auth/refresh', { csrf: true });
  assert.equal(renewed.status, 200);
  absolute.accessToken = renewed.body.accessToken;
  ctx.clock.advanceMinutes(19);
  assert.equal((await absolute.call('POST', '/admin/auth/refresh', { csrf: true })).status, 401);
});
test('refresh rotation rejects replay and revokes the session; grant revocation is immediate', async () => {
  const b = await login(),
    old = b.cookies.get('famfin_admin_rt')!;
  assert.equal((await b.call('POST', '/admin/auth/refresh', { csrf: true })).status, 200);
  const replay = ctx.browser();
  replay.cookies.set('famfin_admin_rt', old);
  assert.equal((await replay.call('POST', '/admin/auth/refresh', { csrf: true })).status, 401);
  assert.equal((await b.call('GET', '/admin/overview')).status, 401);
  const another = await login();
  await ctx.db.platformOwner.update({ where: { id: 1 }, data: { revokedAt: ctx.clock.now() } });
  assert.equal((await another.call('GET', '/admin/overview')).status, 401);
  await ctx.db.platformOwner.update({ where: { id: 1 }, data: { revokedAt: null } });
});
test('privacy approval records review without deletion; external completion needs evidence and approval', async () => {
  const user = await registered(),
    b = await login();
  const request = await user.b.call('POST', '/users/me/data-requests', {
    body: { type: 'erasure' },
  });
  const id = request.body.id;
  assert.equal(
    (
      await action(b, 'privacy', id, 'complete_external', {
        evidenceReference: 'fixture reference',
      })
    ).status,
    409,
  );
  assert.equal((await action(b, 'privacy', id, 'approve')).status, 202);
  assert.equal(
    (await ctx.db.dataRightsRequest.findUniqueOrThrow({ where: { id } })).status,
    'pending',
  );
  assert.ok(await ctx.db.user.findUnique({ where: { id: user.userId } }));
  assert.equal((await action(b, 'privacy', id, 'complete_external')).status, 409);
  assert.equal(
    (
      await action(b, 'privacy', id, 'complete_external', {
        evidenceReference: 'external-fixture-completion',
      })
    ).status,
    202,
  );
  assert.equal(
    (await ctx.db.dataRightsRequest.findUniqueOrThrow({ where: { id } })).status,
    'completed',
  );
  assert.equal((await action(b, 'privacy', id, 'approve')).status, 409);
});
test('holds validate subjects and expiry, record actor attribution and cannot be silently released twice', async () => {
  const b = await login();
  const invalid = await b.call('POST', '/admin/holds', {
    csrf: true,
    body: { subjectType: 'household', subjectId: randomUUID(), reason: 'Fixture hold' },
  });
  assert.equal(invalid.status, 404);
  const hold = await b.call('POST', '/admin/holds', {
    csrf: true,
    body: {
      subjectType: 'household',
      subjectId: customer.householdId,
      reason: 'Fixture preservation hold',
    },
  });
  assert.equal(hold.status, 201);
  assert.equal((await action(b, 'holds', hold.body.id, 'release')).status, 202);
  assert.equal((await action(b, 'holds', hold.body.id, 'release')).status, 409);
  assert.equal(
    await ctx.db.auditEvent.count({
      where: { action: 'admin.holds.create', actorUserId: founder.userId, targetId: hold.body.id },
    }),
    1,
  );
});
test('email retry excludes OTPs, expired/sent events and non-delivery failures; concurrent retry queues once', async () => {
  const b = await login();
  const make = (type: string, status: 'failed' | 'sent' = 'failed') =>
    ctx.db.outboxEvent.create({
      data: {
        type,
        status,
        recipientUserId: customer.userId,
        lastError: 'send_failed:ECONNREFUSED',
        availableAt: ctx.clock.now(),
        createdAt: ctx.clock.now(),
      },
    });
  const otp = await make('email.otp_code');
  assert.equal((await action(b, 'emails', otp.id, 'retry')).status, 409);
  const sent = await make('email.welcome', 'sent');
  assert.equal((await action(b, 'emails', sent.id, 'retry')).status, 409);
  const event = await make('email.welcome');
  const result = await Promise.all([
    action(b, 'emails', event.id, 'retry'),
    action(b, 'emails', event.id, 'retry'),
  ]);
  assert.deepEqual(result.map((r) => r.status).sort(), [202, 409]);
  assert.equal(
    (await ctx.db.outboxEvent.findUniqueOrThrow({ where: { id: event.id } })).status,
    'pending',
  );
});
test('health reports missing heartbeat as unknown and closed households cannot be reopened by suspension actions', async () => {
  const b = await login();
  const health = await b.call('GET', '/admin/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.worker.status, 'unknown');
  const user = await registered();
  await ctx.db.household.update({
    where: { id: user.householdId },
    data: { closedAt: ctx.clock.now() },
  });
  assert.equal((await action(b, 'households', user.householdId, 'reactivate')).status, 409);
});

test('payment retry only schedules matching-provider evidence checks and cannot activate access', async () => {
  const user = await registered(),
    b = await login(),
    now = ctx.clock.now();
  const invoice = await ctx.db.invoice.create({
    data: {
      householdId: user.householdId,
      createdByUserId: user.userId,
      planCode: 'monthly',
      amount: '299.00',
      currency: 'KES',
      periodDays: 30,
    },
  });
  const payment = await ctx.db.paymentAttempt.create({
    data: {
      householdId: user.householdId,
      invoiceId: invoice.id,
      provider: 'fake',
      status: 'pending',
      msisdnMasked: '2547****12',
      checkoutRequestId: randomUUID(),
      nextCheckAt: new Date(now.getTime() + 60000),
    },
  });
  const subscription = await ctx.db.subscription.findUniqueOrThrow({
    where: { householdId: user.householdId },
  });
  assert.equal((await action(b, 'payments', payment.id, 'retry')).status, 202);
  assert.equal(
    (
      await ctx.db.paymentAttempt.findUniqueOrThrow({ where: { id: payment.id } })
    ).nextCheckAt.toISOString(),
    now.toISOString(),
  );
  assert.equal(
    (await ctx.db.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).status,
    'pending',
  );
  assert.equal(
    (await ctx.db.subscription.findUniqueOrThrow({ where: { householdId: user.householdId } }))
      .currentPeriodEnd,
    subscription.currentPeriodEnd,
  );
  await ctx.db.paymentAttempt.update({ where: { id: payment.id }, data: { provider: 'mpesa' } });
  assert.equal((await action(b, 'payments', payment.id, 'retry')).status, 409);
  const delivery = await ctx.db.outboxEvent.create({
    data: {
      type: 'email.welcome',
      status: 'failed',
      lastError: 'send_failed:ECONNREFUSED',
      recipientUserId: user.userId,
    },
  });
  const previous = ctx.env.EMAIL_PROVIDER;
  ctx.env.EMAIL_PROVIDER = 'none';
  try {
    assert.equal((await action(b, 'emails', delivery.id, 'retry')).status, 503);
  } finally {
    ctx.env.EMAIL_PROVIDER = previous;
  }
});

test('currency changes need a recent password, are audited and reach customers', async () => {
  const b = await login();
  const save = (currency: string) =>
    b.call('POST', '/admin/settings', { csrf: true, body: { currency } });
  assert.equal((await save('EUR')).status, 400);
  assert.equal((await save('USD')).status, 200);
  const user = await registered();
  assert.equal((await user.b.call('GET', '/users/me')).body.currency, 'USD');
  assert.equal((await save('KES')).body.currency, 'KES');
  assert.ok(
    await ctx.db.auditEvent.count({
      where: { action: 'admin.settings.update', outcome: 'success' },
    }),
  );
  ctx.clock.advanceMinutes(6);
  assert.equal((await save('USD')).body.code, 'reauthentication_required');
});

test('the activity feed names finance events without amounts or descriptions', async () => {
  const b = await login(),
    user = await registered();
  await ctx.db.auditEvent.create({
    data: {
      action: 'transaction.create',
      outcome: 'success',
      actorUserId: user.userId,
      householdId: user.householdId,
      metadata: { amount: 'PRIVATE_AMOUNT', description: 'PRIVATE_DESCRIPTION' },
    },
  });
  const all = await b.call('GET', `/admin/users/${user.userId}/activity`);
  assert.equal(all.status, 200);
  assert.ok(!JSON.stringify(all.body).includes('PRIVATE_'));
  const finance = await b.call('GET', `/admin/users/${user.userId}/activity?kind=finance`);
  assert.deepEqual(
    finance.body.items.map((e: { title: string }) => e.title),
    ['Added a transaction'],
  );
  assert.equal((await b.call('GET', `/admin/users/${randomUUID()}/activity`)).status, 404);
  assert.equal((await user.b.call('GET', `/admin/users/${user.userId}/activity`)).status, 401);
});

test('timed suspension records its end, one session can be revoked and reset can be forced', async () => {
  const b = await login(),
    user = await registered();
  const send = (body: Record<string, unknown>) =>
    b.call('POST', `/admin/users/${user.userId}/actions`, {
      csrf: true,
      body: { reason: 'Integration fixture operation', ...body },
    });
  const session = await ctx.db.refreshSession.findFirstOrThrow({
    where: { userId: user.userId, revokedAt: null, rotatedAt: null },
  });
  assert.equal((await send({ action: 'revoke_session', sessionId: session.id })).status, 202);
  assert.equal((await user.b.call('GET', '/users/me')).status, 401);

  assert.equal((await send({ action: 'suspend', duration: '24h', notify: true })).status, 202);
  const suspended = await ctx.db.user.findUniqueOrThrow({ where: { id: user.userId } });
  assert.equal(
    suspended.suspendedUntil?.toISOString(),
    new Date(ctx.clock.now().getTime() + 86_400_000).toISOString(),
  );
  assert.equal(await ctx.outboxCount({ type: 'email.account_suspended' }), 1);
  assert.equal((await send({ action: 'reactivate' })).status, 202);

  assert.equal((await send({ action: 'revoke_sessions', requireReset: true })).status, 202);
  const login2 = await ctx
    .browser()
    .call('POST', '/auth/login', { body: { email: user.email, password: PASSWORD } });
  assert.equal(login2.body.code, 'password_reset_required');
});

test('founder credential limit is enforced without weakening the shared auth policy', async () => {
  const b = ctx.browser();
  for (let i = 0; i < 5; i++)
    assert.equal(
      (
        await b.call('POST', '/admin/auth/login', {
          csrf: true,
          body: { email: founder.email, password: 'incorrect' },
        })
      ).status,
      401,
    );
  assert.equal(
    (
      await b.call('POST', '/admin/auth/login', {
        csrf: true,
        body: { email: founder.email, password: PASSWORD },
      })
    ).status,
    429,
  );
});

test('password reset revokes both admin sessions and outstanding founder challenges', async () => {
  const b = await login(),
    browser = ctx.browser();
  const challenge = await browser.call('POST', '/admin/auth/login', {
    csrf: true,
    body: { email: founder.email, password: PASSWORD },
  });
  assert.equal(challenge.status, 202);
  const oldCode = await ctx.readOtp(challenge.body.challengeId);
  const reset = await browser.call('POST', '/auth/password/forgot', {
    body: { email: founder.email },
  });
  assert.equal(reset.status, 202);
  const result = await browser.call('POST', '/auth/password/reset', {
    body: {
      challengeId: reset.body.challengeId,
      code: await ctx.readOtp(reset.body.challengeId),
      newPassword: 'another isolated test passphrase',
    },
  });
  assert.equal(result.status, 204);
  assert.equal((await b.call('GET', '/admin/overview')).status, 401);
  assert.equal(
    (
      await browser.call('POST', '/admin/auth/verify', {
        csrf: true,
        body: { challengeId: challenge.body.challengeId, code: oldCode },
      })
    ).status,
    422,
  );
});
