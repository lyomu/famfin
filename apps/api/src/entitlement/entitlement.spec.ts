import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allows, effectiveStatus, trialEnd } from './entitlement.js';
import type { SubscriptionLike } from './entitlement.js';

const start = new Date('2026-11-01T09:00:00.000Z');
const trial: SubscriptionLike = {
  status: 'trialing',
  trialEndsAt: trialEnd(start, 30),
  currentPeriodEnd: null,
  graceEndsAt: null,
  cancelAtPeriodEnd: false,
};
const at = (iso: string) => new Date(iso);

test('trial lasts exactly 30 days from signup', () => {
  assert.equal(trial.trialEndsAt.toISOString(), '2026-12-01T09:00:00.000Z');
  assert.equal(effectiveStatus(trial, at('2026-12-01T08:59:59.999Z')), 'trialing');
  assert.equal(effectiveStatus(trial, at('2026-12-01T09:00:00.000Z')), 'expired');
});

test('trial expiry goes straight to expired, independent of any scheduler', () => {
  assert.equal(effectiveStatus(trial, at('2027-06-01T00:00:00Z')), 'expired');
});

const paid: SubscriptionLike = {
  status: 'active',
  trialEndsAt: trial.trialEndsAt,
  currentPeriodEnd: at('2027-01-01T00:00:00Z'),
  graceEndsAt: null,
  cancelAtPeriodEnd: false,
};

test('active → past_due for 3 days after period end → expired', () => {
  assert.equal(effectiveStatus(paid, at('2026-12-31T23:59:59Z')), 'active');
  assert.equal(effectiveStatus(paid, at('2027-01-01T00:00:00Z')), 'past_due');
  assert.equal(effectiveStatus(paid, at('2027-01-03T23:59:59Z')), 'past_due');
  assert.equal(effectiveStatus(paid, at('2027-01-04T00:00:00Z')), 'expired');
});

test('cancel_at_period_end keeps access until period end, then canceled (no grace)', () => {
  const c = { ...paid, cancelAtPeriodEnd: true };
  assert.equal(effectiveStatus(c, at('2026-12-31T23:59:59Z')), 'active');
  assert.equal(effectiveStatus(c, at('2027-01-01T00:00:00Z')), 'canceled');
});

test('stored canceled/expired stay as they are', () => {
  assert.equal(
    effectiveStatus({ ...paid, status: 'canceled' }, at('2026-11-02T00:00:00Z')),
    'canceled',
  );
  assert.equal(
    effectiveStatus({ ...paid, status: 'expired' }, at('2026-11-02T00:00:00Z')),
    'expired',
  );
});

test('D04 access matrix', () => {
  for (const s of ['trialing', 'active'] as const) {
    assert.ok(allows(s, 'read') && allows(s, 'write'));
  }
  assert.ok(allows('past_due', 'read'));
  assert.ok(!allows('past_due', 'write'));
  for (const s of ['expired', 'canceled'] as const) {
    assert.ok(!allows(s, 'read') && !allows(s, 'write'));
  }
});
