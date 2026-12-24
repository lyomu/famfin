import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  activityEvent,
  activityFilter,
  describeDevice,
  nairobiDate,
  nairobiDayStart,
} from './activity.js';

const row = { id: '1', outcome: 'success', occurredAt: new Date('2026-12-24T10:00:00Z') };

test('finance events expose the name only, never metadata', () => {
  const event = activityEvent({
    ...row,
    action: 'transaction.create',
    metadata: { amount: '500.00', reason: 'rent' },
  });
  assert.equal(event.detail, null);
  assert.ok(!JSON.stringify(event).includes('500'));
});

test('operator actions match only when the account is the target', () => {
  const filter = activityFilter('u1', 'security');
  assert.equal(filter.OR.length, 2);
  assert.equal(activityFilter('u1', 'finance').OR.length, 1);
  assert.equal(
    activityEvent({ ...row, action: 'admin.users.suspend', metadata: { reason: 'Abuse' } }).detail,
    'Abuse',
  );
});

test('devices and Nairobi days', () => {
  assert.deepEqual(
    describeDevice('Mozilla/5.0 (Windows NT 10.0) AppleWebKit Chrome/140 Safari/537.36 Edg/140'),
    { browser: 'Edge', system: 'Windows' },
  );
  const now = new Date('2026-12-24T22:30:00Z'); // already the 25th in Nairobi
  assert.equal(nairobiDayStart(now, 0).toISOString(), '2026-12-24T21:00:00.000Z');
  assert.equal(nairobiDate(now), '2026-12-25');
});
