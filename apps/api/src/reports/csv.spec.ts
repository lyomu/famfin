import assert from 'node:assert/strict';
import { test } from 'node:test';
import { csvCell, csvLine } from './csv.js';
import { billStatus } from '../bills/status.js';

test('csvCell neutralises formula prefixes (=, +, -, @, TAB, CR)', () => {
  for (const c of ['=1', '+1', '-1', '@a']) assert.equal(csvCell(c), `'${c}`);
  assert.equal(csvCell('\tx'), "'\tx");
  assert.equal(csvCell('\rx'), `"'\rx"`);
});

test('csvCell quotes commas, quotes, newlines and outer spaces; keeps Unicode', () => {
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('q"q'), '"q""q"');
  assert.equal(csvCell('l1\nl2'), '"l1\nl2"');
  assert.equal(csvCell(' pad '), '" pad "');
  assert.equal(csvCell('Ünï'), 'Ünï');
  assert.equal(csvCell('-12.50', false), '-12.50', 'numeric cells are not prefixed');
});

test('csvLine ends with CRLF', () => {
  assert.equal(csvLine([{ value: 'a' }, { value: '1.00', text: false }]), 'a,1.00\r\n');
});

test('billStatus: active payment wins; due today upcoming; earlier is overdue', () => {
  const d = (s: string) => new Date(`${s}T00:00:00Z`);
  assert.equal(billStatus(d('2026-11-15'), true, '2026-12-30'), 'paid');
  assert.equal(billStatus(d('2026-11-15'), false, '2026-11-15'), 'upcoming');
  assert.equal(billStatus(d('2026-11-15'), false, '2026-11-16'), 'overdue');
});
