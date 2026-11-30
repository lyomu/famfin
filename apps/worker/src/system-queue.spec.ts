import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleSystemJob } from './system-queue.js';

test('ping job returns pong', () => {
  assert.deepEqual(handleSystemJob({ name: 'ping', data: {} }), { pong: true });
});

test('unknown jobs are rejected so they retry/dead-letter instead of vanishing', () => {
  assert.throws(() => handleSystemJob({ name: 'other', data: {} }), /Unknown system job/);
});
