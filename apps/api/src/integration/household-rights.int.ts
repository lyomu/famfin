/* eslint-disable @typescript-eslint/no-explicit-any -- parsing arbitrary JSON bodies in tests */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { household } from './finance-helpers.js';
import { PASSWORD, registerUser, startApp } from './harness.js';
import type { Ctx } from './harness.js';

let ctx: Ctx;
before(async () => {
  ctx = await startApp();
  ctx.clock.set('2026-12-01T09:00:00Z');
});
after(async () => {
  await ctx.close();
});

describe('D10 ownership transfer', () => {
  test('owner initiates to an active member; wrong password, self-target and foreign ids are rejected', async () => {
    const h = await household(ctx);
    assert.equal(
      (
        await h.admin.b.call('POST', '/household/transfer-ownership', {
          body: { toUserId: h.contributor.userId, password: PASSWORD },
        })
      ).status,
      403,
      'non-owner cannot initiate',
    );
    assert.equal(
      (
        await h.owner.b.call('POST', '/household/transfer-ownership', {
          body: { toUserId: h.admin.userId, password: 'wrong password' },
        })
      ).status,
      403,
      'wrong password',
    );
    assert.equal(
      (
        await h.owner.b.call('POST', '/household/transfer-ownership', {
          body: { toUserId: h.owner.userId, password: PASSWORD },
        })
      ).status,
      400,
      'cannot target self',
    );
    const foreign = await registerUser(ctx);
    assert.equal(
      (
        await h.owner.b.call('POST', '/household/transfer-ownership', {
          body: { toUserId: foreign.userId, password: PASSWORD },
        })
      ).status,
      404,
      'not an active member of this household',
    );
    const r = await h.owner.b.call('POST', '/household/transfer-ownership', {
      body: { toUserId: h.admin.userId, password: PASSWORD },
    });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    assert.equal(r.body.status, 'pending');
    const pending = await h.owner.b.call('GET', '/household/transfer-ownership');
    assert.equal(pending.status, 200);
    assert.equal(pending.body.id, r.body.id);
    // One pending transfer at a time.
    assert.equal(
      (
        await h.owner.b.call('POST', '/household/transfer-ownership', {
          body: { toUserId: h.viewer.userId, password: PASSWORD },
        })
      ).status,
      409,
    );
  });

  test('only the named recipient can accept; acceptance swaps roles atomically and is not replayable', async () => {
    const h = await household(ctx);
    const r = await h.owner.b.call('POST', '/household/transfer-ownership', {
      body: { toUserId: h.admin.userId, password: PASSWORD },
    });
    assert.equal(r.status, 202);
    const id = r.body.id;
    assert.equal(
      (await h.contributor.b.call('POST', `/household/transfer-ownership/${id}/accept`)).status,
      404,
      'wrong user cannot accept',
    );
    const accept = await h.admin.b.call('POST', `/household/transfer-ownership/${id}/accept`);
    assert.equal(accept.status, 200, JSON.stringify(accept.body));

    // Verify via /household (role in context) for each party.
    assert.equal((await h.admin.b.call('GET', '/household')).body.role, 'owner');
    assert.equal((await h.owner.b.call('GET', '/household')).body.role, 'administrator');

    // Cannot accept again: already resolved.
    assert.equal(
      (await h.admin.b.call('POST', `/household/transfer-ownership/${id}/accept`)).status,
      404,
    );
  });

  test('the named recipient can decline instead of accepting, after which it cannot be accepted', async () => {
    const h = await household(ctx);
    const r = await h.owner.b.call('POST', '/household/transfer-ownership', {
      body: { toUserId: h.admin.userId, password: PASSWORD },
    });
    const id = r.body.id;
    assert.equal(
      (await h.contributor.b.call('POST', `/household/transfer-ownership/${id}/decline`)).status,
      404,
      'only the named recipient can decline',
    );
    assert.equal(
      (await h.admin.b.call('POST', `/household/transfer-ownership/${id}/decline`)).status,
      204,
    );
    assert.equal(
      (await h.admin.b.call('POST', `/household/transfer-ownership/${id}/accept`)).status,
      404,
      'a declined transfer cannot later be accepted',
    );
    assert.equal(
      (await h.owner.b.call('GET', '/household')).body.role,
      'owner',
      'ownership unchanged',
    );
  });

  test('the initiating owner can cancel a pending transfer before acceptance', async () => {
    const h = await household(ctx);
    const r = await h.owner.b.call('POST', '/household/transfer-ownership', {
      body: { toUserId: h.admin.userId, password: PASSWORD },
    });
    const id = r.body.id;
    assert.equal(
      (await h.admin.b.call('DELETE', `/household/transfer-ownership/${id}`)).status,
      403,
      'only the from-user (owner) can cancel',
    );
    assert.equal(
      (await h.owner.b.call('DELETE', `/household/transfer-ownership/${id}`)).status,
      204,
    );
    assert.equal(
      (await h.admin.b.call('POST', `/household/transfer-ownership/${id}/accept`)).status,
      404,
      'a canceled transfer cannot be accepted',
    );
    // A new transfer can now be initiated.
    assert.equal(
      (
        await h.owner.b.call('POST', '/household/transfer-ownership', {
          body: { toUserId: h.admin.userId, password: PASSWORD },
        })
      ).status,
      202,
    );
  });
});

describe('D10 household closure', () => {
  test('requires password reauth, exact typed name, and no active hold; restricts all household-scoped access after', async () => {
    const h = await household(ctx);
    assert.equal(
      (
        await h.admin.b.call('POST', '/household/close', {
          body: { password: PASSWORD, confirmName: 'x' },
        })
      ).status,
      403,
      'non-owner cannot close',
    );
    assert.equal(
      (
        await h.owner.b.call('POST', '/household/close', {
          body: { password: 'wrong', confirmName: 'Test household' },
        })
      ).status,
      403,
      'wrong password',
    );
    const name = (await h.owner.b.call('GET', '/household')).body.name;
    assert.equal(
      (
        await h.owner.b.call('POST', '/household/close', {
          body: { password: PASSWORD, confirmName: 'not the name' },
        })
      ).status,
      400,
      'confirm name mismatch',
    );
    await ctx.db.retentionHold.create({
      data: { subjectType: 'household', subjectId: h.householdId, reason: 'test hold' },
    });
    assert.equal(
      (
        await h.owner.b.call('POST', '/household/close', {
          body: { password: PASSWORD, confirmName: name },
        })
      ).status,
      409,
      'an active hold blocks closure',
    );
    await ctx.db.retentionHold.updateMany({
      where: { subjectType: 'household', subjectId: h.householdId },
      data: { releasedAt: ctx.clock.now() },
    });
    const closed = await h.owner.b.call('POST', '/household/close', {
      body: { password: PASSWORD, confirmName: name },
    });
    assert.equal(closed.status, 202, JSON.stringify(closed.body));

    for (const member of [h.owner, h.admin, h.contributor, h.viewer])
      assert.equal(
        (await member.b.call('GET', '/household')).status,
        403,
        `${member.userId} denied after closure`,
      );
    const sub = await ctx.db.subscription.findUnique({ where: { householdId: h.householdId } });
    assert.equal(sub!.status, 'canceled');

    assert.equal(
      (
        await h.owner.b.call('POST', '/household/close', {
          body: { password: PASSWORD, confirmName: name },
        })
      ).status,
      403,
      'a closed household rejects further household-scoped calls at the guard, before the handler',
    );
  });
});

describe('D10 own-data rights requests', () => {
  test('creates a pending request, rejects a duplicate pending request of the same type, lists own history, requires auth', async () => {
    const u = await registerUser(ctx);
    assert.equal(
      (await ctx.browser().call('POST', '/users/me/data-requests', { body: { type: 'erasure' } }))
        .status,
      401,
    );
    const r = await u.b.call('POST', '/users/me/data-requests', { body: { type: 'erasure' } });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    assert.equal(r.body.status, 'pending');
    assert.equal(
      (await u.b.call('POST', '/users/me/data-requests', { body: { type: 'erasure' } })).status,
      409,
      'duplicate pending request of the same type',
    );
    assert.equal(
      (await u.b.call('POST', '/users/me/data-requests', { body: { type: 'export' } })).status,
      202,
      'a different type is independent',
    );
    const list = await u.b.call('GET', '/users/me/data-requests');
    assert.equal(list.status, 200);
    assert.equal(list.body.length, 2);
    assert.deepEqual(list.body.map((x: any) => x.type).sort(), ['erasure', 'export']);
  });
});
