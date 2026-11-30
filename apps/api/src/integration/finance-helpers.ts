/* eslint-disable @typescript-eslint/no-explicit-any -- parsing arbitrary JSON bodies in tests */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { registerUser, uniqueEmail } from './harness.js';
import type { Browser, Ctx } from './harness.js';

export type Registered = Awaited<ReturnType<typeof registerUser>>;
export type Role = 'administrator' | 'contributor' | 'viewer';

/** A valid Idempotency-Key (16-64 chars of [A-Za-z0-9_-]). */
export const key = () => `k${randomUUID().replace(/-/g, '').slice(0, 24)}`;

export async function categories(b: Browser, includeArchived = true): Promise<any[]> {
  const r = await b.call('GET', `/categories?includeArchived=${includeArchived}`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.items;
}

export async function catId(b: Browser, name: string, includeArchived = true): Promise<string> {
  const found = (await categories(b, includeArchived)).find((c) => c.name === name);
  assert.ok(found, `category ${name} not found`);
  return found.id;
}

export const EXPENSE = 'Food & groceries';
export const INCOME = 'Salary & wages';

export function txBody(categoryId: string, over: Record<string, unknown> = {}) {
  return {
    type: 'expense',
    amount: '10.00',
    description: 'Test purchase',
    categoryId,
    method: 'Cash',
    date: '2026-11-15',
    ...over,
  };
}

export async function addTx(
  b: Browser,
  categoryId: string,
  over: Record<string, unknown> = {},
  idempotencyKey = key(),
) {
  return b.call('POST', '/transactions', {
    body: txBody(categoryId, over),
    headers: { 'idempotency-key': idempotencyKey },
  });
}

export async function mustAddTx(
  b: Browser,
  categoryId: string,
  over: Record<string, unknown> = {},
): Promise<any> {
  const r = await addTx(b, categoryId, over);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}

/** Owner invites a brand-new user with `role`; the invitee registers via token and accepts. */
export async function addMember(ctx: Ctx, owner: Browser, role: Role) {
  const email = uniqueEmail('member');
  const inv = await owner.call('POST', '/household/invite', { body: { email, role } });
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  const token = await ctx.readInviteToken(inv.body.id);
  const user = await registerUser(ctx, { email, inviteToken: token });
  const accepted = await user.b.call('POST', '/household/invitations/accept', { body: { token } });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  return user;
}

/** Household with an owner plus one member of each role. */
export async function household(ctx: Ctx) {
  const owner = await registerUser(ctx);
  const admin = await addMember(ctx, owner.b, 'administrator');
  const contributor = await addMember(ctx, owner.b, 'contributor');
  const viewer = await addMember(ctx, owner.b, 'viewer');
  return { owner, admin, contributor, viewer, householdId: owner.householdId! };
}
