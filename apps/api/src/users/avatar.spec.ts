import assert from 'node:assert/strict';
import { test } from 'node:test';
import { avatarDataUrl, parseAvatar } from './avatar.js';

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64');

test('accepts a JPEG and round-trips it', () => {
  const parsed = parseAvatar(`data:image/jpeg;base64,${jpeg}`);
  assert.equal(avatarDataUrl(parsed), `data:image/jpeg;base64,${jpeg}`);
});

test('rejects a type that does not match the bytes, other types and oversize images', () => {
  assert.throws(() => parseAvatar(`data:image/png;base64,${jpeg}`));
  assert.throws(() => parseAvatar('data:image/svg+xml;base64,PHN2Zz4='));
  const big = Buffer.alloc(70_000);
  big.set([0xff, 0xd8, 0xff]);
  assert.throws(() => parseAvatar(`data:image/jpeg;base64,${big.toString('base64')}`));
});
