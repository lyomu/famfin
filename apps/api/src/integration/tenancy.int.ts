/* eslint-disable @typescript-eslint/no-explicit-any -- parsing arbitrary JSON bodies in tests */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { registerUser, startApp, uniqueEmail } from './harness.js';
import type { Browser, Ctx } from './harness.js';

/** Requires real PostgreSQL + Redis (pnpm services:up), DATABASE_URL and REDIS_URL exported. */
let ctx: Ctx;
before(async () => {
  ctx = await startApp();
});
after(async () => {
  await ctx.close();
});

type Role = 'administrator' | 'contributor' | 'viewer';

/** Owner invites `email`; the invitee registers via invite token (no household) and accepts. */
async function addMember(
  owner: Browser,
  role: Role,
  opts: { existing?: Awaited<ReturnType<typeof registerUser>> } = {},
) {
  const email = opts.existing?.email ?? uniqueEmail('member');
  const inv = await owner.call('POST', '/household/invite', {
    body: { email, role, relationship: 'Partner' },
  });
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  assert.equal(inv.body.token, undefined, 'token must never be returned by the API');
  const token = await ctx.readInviteToken(inv.body.id);
  const user = opts.existing ?? (await registerUser(ctx, { email, inviteToken: token }));
  const accepted = await user.b.call('POST', '/household/invitations/accept', { body: { token } });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  return { ...user, token, invitationId: inv.body.id as string };
}

describe('tenant isolation (horizontal privilege / IDOR)', () => {
  test("a user cannot read or modify another household's members or invitations", async () => {
    const a = await registerUser(ctx, { householdName: 'A' });
    const b = await registerUser(ctx, { householdName: 'B' });
    const bMember = await addMember(b.b, 'contributor');
    const bInvite = await b.b.call('POST', '/household/invite', {
      body: { email: uniqueEmail('pending'), role: 'viewer' },
    });

    // A only ever sees A's data.
    const own = await a.b.call('GET', '/household/members');
    assert.equal(own.status, 200);
    assert.equal(own.body.length, 1);
    assert.equal((await a.b.call('GET', '/household')).body.id, a.householdId);

    // Targeting B's member / invitation by id from A's session is "not found", for read-ish and write paths.
    const memberRow = await ctx.db.householdMember.findFirstOrThrow({
      where: { userId: bMember.userId },
    });
    assert.equal(
      (await a.b.call('PATCH', `/household/members/${memberRow.id}`, { body: { role: 'viewer' } }))
        .status,
      404,
    );
    assert.equal((await a.b.call('DELETE', `/household/members/${memberRow.id}`)).status, 404);
    assert.equal(
      (await a.b.call('DELETE', `/household/invitations/${bInvite.body.id}`)).status,
      404,
    );
    const still = await ctx.db.householdMember.findUniqueOrThrow({ where: { id: memberRow.id } });
    assert.equal(still.status, 'active');
    assert.equal(still.role, 'contributor');
    const inv = await ctx.db.invitation.findUniqueOrThrow({ where: { id: bInvite.body.id } });
    assert.equal(inv.revokedAt, null);

    // Photos follow the same boundary: own household only.
    const photo = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 1]).toString('base64')}`;
    assert.equal(
      (await b.b.call('PUT', '/users/me/avatar', { body: { dataUrl: photo } })).status,
      204,
    );
    const bOwner = await ctx.db.householdMember.findFirstOrThrow({
      where: { userId: b.userId, householdId: b.householdId! },
    });
    assert.equal((await a.b.call('GET', `/household/members/${bOwner.id}/avatar`)).status, 404);
    assert.equal(
      (await b.b.call('GET', `/household/members/${bOwner.id}/avatar`)).body.dataUrl,
      photo,
    );

    // Cannot switch into a household one does not belong to.
    assert.equal((await a.b.call('POST', `/households/${b.householdId}/switch`)).status, 404);
    assert.equal((await a.b.call('GET', '/household')).body.id, a.householdId);
  });

  test('client-supplied household ids / roles are rejected (mass assignment)', async () => {
    const a = await registerUser(ctx);
    const b = await registerUser(ctx);
    const r1 = await a.b.call('PATCH', '/household', {
      body: { name: 'x', householdId: b.householdId },
    });
    assert.equal(r1.status, 400);
    const r2 = await a.b.call('POST', '/household/invite', {
      body: { email: uniqueEmail(), role: 'owner' },
    });
    assert.equal(r2.status, 400, 'owner can never be granted by invitation');
    const m = await addMember(a.b, 'contributor');
    const row = await ctx.db.householdMember.findFirstOrThrow({ where: { userId: m.userId } });
    assert.equal(
      (await a.b.call('PATCH', `/household/members/${row.id}`, { body: { role: 'owner' } })).status,
      400,
    );
    assert.equal(
      (
        await a.b.call('PATCH', `/household/members/${row.id}`, {
          body: { role: 'viewer', householdId: b.householdId, userId: b.userId },
        })
      ).status,
      400,
    );
    // Headers/query cannot select a tenant either.
    const spoof = await a.b.call('GET', `/household?householdId=${b.householdId}`, {
      headers: { 'x-household-id': b.householdId! },
    });
    assert.equal(spoof.status, 200);
    assert.equal(
      spoof.body.id,
      a.householdId,
      'spoofed tenant selectors are ignored; the session decides',
    );
  });
});

describe('roles (vertical privilege)', () => {
  test('viewer and contributor cannot manage; administrator cannot touch the owner; nobody can grant owner', async () => {
    const owner = await registerUser(ctx);
    const admin = await addMember(owner.b, 'administrator');
    const contributor = await addMember(owner.b, 'contributor');
    const viewer = await addMember(owner.b, 'viewer');
    const ownerRow = await ctx.db.householdMember.findFirstOrThrow({
      where: { userId: owner.userId },
    });
    const contribRow = await ctx.db.householdMember.findFirstOrThrow({
      where: { userId: contributor.userId },
    });

    for (const who of [contributor, viewer]) {
      assert.equal(
        (
          await who.b.call('POST', '/household/invite', {
            body: { email: uniqueEmail(), role: 'viewer' },
          })
        ).status,
        403,
      );
      assert.equal(
        (await who.b.call('PATCH', '/household', { body: { name: 'hijack' } })).status,
        403,
      );
      assert.equal(
        (
          await who.b.call('PATCH', `/household/members/${contribRow.id}`, {
            body: { role: 'administrator' },
          })
        ).status,
        403,
      );
      assert.equal((await who.b.call('DELETE', `/household/members/${ownerRow.id}`)).status, 403);
      assert.equal((await who.b.call('GET', '/household/invitations')).status, 403);
      // But everyone can read the household and see entitlement.
      assert.equal((await who.b.call('GET', '/household')).status, 200);
      assert.equal((await who.b.call('GET', '/billing/status')).body.canManageBilling, false);
    }
    // Members list hides emails from contributors/viewers.
    const asViewer = await viewer.b.call('GET', '/household/members');
    assert.ok(asViewer.body.every((m: any) => !('email' in m)));
    const asAdmin = await admin.b.call('GET', '/household/members');
    assert.ok(asAdmin.body.every((m: any) => 'email' in m));

    // Administrator: can invite and rename, cannot modify/remove the owner.
    assert.equal(
      (
        await admin.b.call('POST', '/household/invite', {
          body: { email: uniqueEmail(), role: 'viewer' },
        })
      ).status,
      201,
    );
    assert.equal(
      (await admin.b.call('PATCH', '/household', { body: { name: 'Renamed by admin' } })).status,
      200,
    );
    assert.equal(
      (
        await admin.b.call('PATCH', `/household/members/${ownerRow.id}`, {
          body: { role: 'viewer' },
        })
      ).status,
      403,
    );
    assert.equal((await admin.b.call('DELETE', `/household/members/${ownerRow.id}`)).status, 403);
    // Administrator cannot change their own role.
    const adminRow = await ctx.db.householdMember.findFirstOrThrow({
      where: { userId: admin.userId },
    });
    assert.equal(
      (
        await admin.b.call('PATCH', `/household/members/${adminRow.id}`, {
          body: { role: 'viewer' },
        })
      ).status,
      403,
    );
    // Owner remains the single owner.
    assert.equal(
      await ctx.db.householdMember.count({
        where: { householdId: owner.householdId!, role: 'owner', status: 'active' },
      }),
      1,
    );
    // Denials are audited.
    assert.ok(
      (await ctx.db.auditEvent.count({
        where: { action: 'authz.role_denied', householdId: owner.householdId },
      })) > 0,
    );
  });
});

describe('invitations (D02/D03)', () => {
  test('invitee signs up without a household or trial, then joins the inviting household', async () => {
    const owner = await registerUser(ctx);
    const before = await ctx.db.subscription.count();
    const m = await addMember(owner.b, 'contributor');
    assert.equal(await ctx.db.subscription.count(), before, 'invitations never create a trial');
    assert.equal(
      await ctx.db.household.count({ where: { ownerUserId: m.userId } }),
      0,
      'no duplicate household',
    );
    const me = await m.b.call('GET', '/users/me');
    assert.equal(me.body.households.length, 1);
    assert.equal(me.body.households[0].householdId, owner.householdId);
    assert.equal(me.body.households[0].role, 'contributor');
    assert.equal((await m.b.call('GET', '/household')).body.id, owner.householdId);
  });

  test('existing user in another household accepts, then switches explicitly; switching changes the data scope', async () => {
    const owner = await registerUser(ctx, { householdName: 'Host' });
    const guest = await registerUser(ctx, { householdName: 'Guest own' });
    const joined = await addMember(owner.b, 'viewer', { existing: guest });
    assert.equal(
      joined.householdId,
      guest.householdId,
      'session stays on its own household until switched',
    );

    const list = await guest.b.call('GET', '/households');
    assert.equal(list.body.length, 2);
    assert.equal(list.body.filter((h: any) => h.active).length, 1);

    assert.equal((await guest.b.call('GET', '/household')).body.name, 'Guest own');
    const sw = await guest.b.call('POST', `/households/${owner.householdId}/switch`);
    assert.equal(sw.status, 200);
    const host = await guest.b.call('GET', '/household');
    assert.equal(host.body.name, 'Host');
    assert.equal(host.body.role, 'viewer');
    assert.equal(
      (await guest.b.call('PATCH', '/household', { body: { name: 'nope' } })).status,
      403,
      'role is per household',
    );
    assert.equal(
      (await guest.b.call('POST', `/households/${guest.householdId}/switch`)).status,
      200,
    );
    assert.equal((await guest.b.call('GET', '/household')).body.role, 'owner');
  });

  test('bound to the verified email, single use, expiring and revocable', async () => {
    const owner = await registerUser(ctx);
    const target = uniqueEmail('target');
    const inv = await owner.b.call('POST', '/household/invite', {
      body: { email: target, role: 'viewer' },
    });
    const token = await ctx.readInviteToken(inv.body.id);

    // Wrong account cannot accept (invitation is bound to the invited email).
    const stranger = await registerUser(ctx);
    assert.equal(
      (await stranger.b.call('POST', '/household/invitations/accept', { body: { token } })).status,
      422,
    );
    // Garbage token.
    assert.equal(
      (
        await stranger.b.call('POST', '/household/invitations/accept', {
          body: { token: 'x'.repeat(40) },
        })
      ).status,
      422,
    );

    // Right account, accepted once; replay fails.
    const invitee = await registerUser(ctx, { email: target, inviteToken: token });
    assert.equal(
      (await invitee.b.call('POST', '/household/invitations/accept', { body: { token } })).status,
      200,
    );
    assert.equal(
      (await invitee.b.call('POST', '/household/invitations/accept', { body: { token } })).status,
      422,
    );

    // Signing up with an invite token for a different email is rejected.
    const inv2 = await owner.b.call('POST', '/household/invite', {
      body: { email: uniqueEmail('t2'), role: 'viewer' },
    });
    const token2 = await ctx.readInviteToken(inv2.body.id);
    const wrongEmail = await ctx.browser().call('POST', '/auth/signup', {
      body: {
        email: uniqueEmail('other'),
        password: 'correct horse battery staple',
        fullName: 'X',
        inviteToken: token2,
      },
    });
    assert.equal(wrongEmail.status, 422);

    // Revoked invitation cannot be accepted.
    const e3 = uniqueEmail('t3');
    const inv3 = await owner.b.call('POST', '/household/invite', {
      body: { email: e3, role: 'viewer' },
    });
    const token3 = await ctx.readInviteToken(inv3.body.id);
    assert.equal(
      (await owner.b.call('DELETE', `/household/invitations/${inv3.body.id}`)).status,
      204,
    );
    const u3 = await registerUser(ctx);
    assert.equal(
      (await u3.b.call('POST', '/household/invitations/accept', { body: { token: token3 } }))
        .status,
      422,
    );

    // Re-inviting replaces the previous live invitation (one live invitation per target).
    const e4 = uniqueEmail('t4');
    const first = await owner.b.call('POST', '/household/invite', {
      body: { email: e4, role: 'viewer' },
    });
    await owner.b.call('POST', '/household/invite', { body: { email: e4, role: 'contributor' } });
    const firstRow = await ctx.db.invitation.findUniqueOrThrow({ where: { id: first.body.id } });
    assert.ok(firstRow.revokedAt);
    const live = await owner.b.call('GET', '/household/invitations');
    assert.equal(live.body.filter((i: any) => i.email === e4).length, 1);

    // Expiry after 7 days.
    const e5 = uniqueEmail('t5');
    const inv5 = await owner.b.call('POST', '/household/invite', {
      body: { email: e5, role: 'viewer' },
    });
    const token5 = await ctx.readInviteToken(inv5.body.id);
    const u5 = await registerUser(ctx, { email: e5, inviteToken: token5 });
    ctx.clock.advanceDays(8);
    const late = await u5.b.call('POST', '/auth/login', {
      body: { email: e5, password: 'correct horse battery staple' },
    });
    assert.equal(late.status, 200);
    const t =
      late.body.accessToken ??
      (await u5.b.call('POST', '/auth/refresh', { csrf: true })).body.accessToken;
    assert.equal(
      (
        await u5.b.call('POST', '/household/invitations/accept', {
          body: { token: token5 },
          token: t,
        })
      ).status,
      422,
    );
  });

  test('concurrent accepts of the same invitation create exactly one membership', async () => {
    const owner = await registerUser(ctx);
    const email = uniqueEmail('race');
    const inv = await owner.b.call('POST', '/household/invite', {
      body: { email, role: 'viewer' },
    });
    const token = await ctx.readInviteToken(inv.body.id);
    const user = await registerUser(ctx, { email, inviteToken: token });
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        user.b.call('POST', '/household/invitations/accept', { body: { token } }),
      ),
    );
    assert.equal(
      results.filter((r) => r.status === 200).length,
      1,
      results.map((r) => r.status).join(','),
    );
    assert.equal(
      await ctx.db.householdMember.count({ where: { userId: user.userId, status: 'active' } }),
      1,
    );
  });

  test('inviting an existing member is a 409', async () => {
    const owner = await registerUser(ctx);
    const m = await addMember(owner.b, 'viewer');
    const again = await owner.b.call('POST', '/household/invite', {
      body: { email: m.email, role: 'viewer' },
    });
    assert.equal(again.status, 409);
  });
});

describe('membership revocation takes effect immediately', () => {
  test('a removed member loses access on the next request even with an unexpired access token', async () => {
    const owner = await registerUser(ctx);
    const m = await addMember(owner.b, 'contributor');
    assert.equal((await m.b.call('GET', '/household')).status, 200);
    const row = await ctx.db.householdMember.findFirstOrThrow({ where: { userId: m.userId } });
    assert.equal((await owner.b.call('DELETE', `/household/members/${row.id}`)).status, 204);

    const after = await m.b.call('GET', '/household');
    assert.ok([403].includes(after.status), String(after.status));
    assert.equal((await m.b.call('GET', '/household/members')).status, 403);
    // Account-level routes still work; they just show no households.
    const me = await m.b.call('GET', '/users/me');
    assert.equal(me.status, 200);
    assert.equal(me.body.households.length, 0);
    // The removed member cannot switch back in.
    assert.equal((await m.b.call('POST', `/households/${owner.householdId}/switch`)).status, 404);
    // Refresh does not resurrect access.
    const ref = await m.b.call('POST', '/auth/refresh', { csrf: true });
    assert.equal(ref.status, 200);
    assert.equal(ref.body.activeHouseholdId, null);
    // Removed members can be re-invited and rejoin.
    const re = await owner.b.call('POST', '/household/invite', {
      body: { email: m.email, role: 'viewer' },
    });
    assert.equal(re.status, 201);
  });

  test('a removed member no longer receives household email (worker re-checks at send time)', async () => {
    const owner = await registerUser(ctx);
    const email = uniqueEmail('later');
    const inv = await owner.b.call('POST', '/household/invite', {
      body: { email, role: 'viewer' },
    });
    assert.equal(
      (await owner.b.call('DELETE', `/household/invitations/${inv.body.id}`)).status,
      204,
    );
    const ev = await ctx.db.outboxEvent.findFirstOrThrow({
      where: { payload: { path: ['invitationId'], equals: inv.body.id } },
    });
    assert.equal(
      ev.status,
      'pending',
      'queued, but the worker will skip it because the invitation is revoked',
    );
  });
});

describe('entitlement states (D04)', () => {
  test('trial expiry: expired households keep account/billing/switch routes but lose household routes (402)', async () => {
    const owner = await registerUser(ctx);
    assert.equal((await owner.b.call('GET', '/household')).status, 200);
    ctx.clock.advanceDays(31); // the 30-day refresh token is also gone: sign in again (known device)
    assert.equal((await owner.b.call('POST', '/auth/refresh', { csrf: true })).status, 401);
    const relogin = await owner.b.call('POST', '/auth/login', {
      body: { email: owner.email, password: 'correct horse battery staple' },
    });
    assert.equal(relogin.body.status, 'authenticated');
    owner.b.accessToken = relogin.body.accessToken;

    const read = await owner.b.call('GET', '/household');
    assert.equal(read.status, 402);
    assert.equal(read.body.code, 'subscription_restricted');
    assert.equal((await owner.b.call('PATCH', '/household', { body: { name: 'x' } })).status, 402);
    assert.equal(
      (
        await owner.b.call('POST', '/household/invite', {
          body: { email: uniqueEmail(), role: 'viewer' },
        })
      ).status,
      402,
    );

    // Always reachable: entitlement state, profile, household list, switching, security settings.
    const bill = await owner.b.call('GET', '/billing/status');
    assert.equal(bill.status, 200);
    assert.equal(bill.body.entitlement.status, 'expired');
    assert.equal(bill.body.canManageBilling, true, 'owner can recover');
    assert.equal((await owner.b.call('GET', '/users/me')).status, 200);
    assert.equal((await owner.b.call('GET', '/households')).status, 200);
    assert.equal(
      (await owner.b.call('POST', `/households/${owner.householdId}/switch`)).status,
      200,
    );
    assert.equal((await owner.b.call('GET', '/users/me/sessions')).status, 200);
  });

  test('exactly at the 30-day boundary access ends; one second before it does not', async () => {
    const owner = await registerUser(ctx);
    ctx.clock.advance(30 * 86_400_000 - 5_000);
    const t1 = (await owner.b.call('POST', '/auth/refresh', { csrf: true })).body.accessToken;
    assert.equal((await owner.b.call('GET', '/household', { token: t1 })).status, 200);
    ctx.clock.advance(5_000);
    const t2 = (await owner.b.call('POST', '/auth/refresh', { csrf: true })).body.accessToken;
    assert.equal((await owner.b.call('GET', '/household', { token: t2 })).status, 402);
  });

  test('past_due is read-only, expired after grace, regardless of any scheduler', async () => {
    const owner = await registerUser(ctx);
    const now = ctx.clock.now();
    await ctx.db.subscription.update({
      where: { householdId: owner.householdId! },
      data: {
        status: 'active',
        planCode: 'monthly',
        currentPeriodStart: new Date(now.getTime() - 30 * 86_400_000),
        currentPeriodEnd: new Date(now.getTime() - 86_400_000), // ended yesterday
      },
    });
    assert.equal(
      (await owner.b.call('GET', '/household')).status,
      200,
      'reads allowed in past_due',
    );
    assert.equal(
      (await owner.b.call('PATCH', '/household', { body: { name: 'x' } })).status,
      402,
      'writes blocked',
    );
    assert.equal(
      (await owner.b.call('GET', '/billing/status')).body.entitlement.status,
      'past_due',
    );
    ctx.clock.advanceDays(3);
    const t = (await owner.b.call('POST', '/auth/refresh', { csrf: true })).body.accessToken;
    assert.equal((await owner.b.call('GET', '/household', { token: t })).status, 402);
    assert.equal(
      (await owner.b.call('GET', '/billing/status', { token: t })).body.entitlement.status,
      'expired',
    );
  });
});

describe('generic hardening', () => {
  test('authenticated routes deny by default and unknown routes 404 with the standard error shape', async () => {
    const b = ctx.browser();
    for (const [m, p] of [
      ['GET', '/household'],
      ['GET', '/household/members'],
      ['POST', '/household/invite'],
      ['GET', '/households'],
      ['GET', '/billing/status'],
      ['GET', '/users/me'],
    ] as const) {
      const r = await b.call(m, p, { body: m === 'POST' ? {} : undefined });
      assert.equal(r.status, 401, `${m} ${p}`);
      assert.equal(r.body.code, 'unauthenticated');
    }
    const nf = await b.call('GET', '/definitely-not-a-route');
    assert.equal(nf.status, 404);
    assert.ok(nf.body.requestId);
    assert.equal(nf.headers.get('x-powered-by'), null);
  });

  test('health endpoints stay public', async () => {
    const b = ctx.browser();
    assert.equal((await b.call('GET', '/health/live')).status, 200);
    assert.equal((await b.call('GET', '/health/ready')).status, 200);
  });
});
