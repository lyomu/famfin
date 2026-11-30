/* eslint-disable @typescript-eslint/no-explicit-any -- parsing arbitrary JSON bodies in tests */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { registerUser, startApp } from './harness.js';
import type { Ctx } from './harness.js';
import {
  addMember,
  addTx,
  catId,
  EXPENSE,
  household,
  INCOME,
  key,
  mustAddTx,
  txBody,
} from './finance-helpers.js';

/** Requires real PostgreSQL + Redis (pnpm services:up), DATABASE_URL and REDIS_URL exported. */
let ctx: Ctx;
before(async () => {
  ctx = await startApp();
});
after(async () => {
  await ctx.close();
});

describe('create: validation', () => {
  test('happy path returns the documented shape with decimal strings', async () => {
    const o = await registerUser(ctx);
    const food = await catId(o.b, EXPENSE);
    const r = await addTx(o.b, food, {
      amount: '1250.00',
      description: 'Groceries',
      method: 'M-Pesa',
      date: '2026-11-30',
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.amount, '1250.00');
    assert.equal(r.body.categoryName, EXPENSE);
    assert.equal(r.body.canEdit, true);
    assert.equal(r.body.createdBy.userId, o.userId);
    assert.equal(r.body.date, '2026-11-30');
    assert.equal(typeof r.body.amount, 'string');
    assert.deepEqual(Object.keys(r.body).sort(), [
      'amount',
      'canEdit',
      'categoryId',
      'categoryName',
      'createdAt',
      'createdBy',
      'date',
      'description',
      'id',
      'linked',
      'method',
      'source',
      'type',
      'updatedAt',
    ]);
  });

  test('amounts: only positive decimals with at most 2 places and 12 integer digits are accepted', async () => {
    const o = await registerUser(ctx);
    const food = await catId(o.b, EXPENSE);
    const bad = [
      '0',
      '0.00',
      '0.001',
      '1234567890123',
      '-5',
      '-0.01',
      '1e3',
      '1E3',
      'abc',
      '',
      ' 5',
      '5 ',
      '5.',
      '.5',
      '1,000',
      '१२३',
      '0x10',
      'NaN',
      'Infinity',
      '1.234',
    ];
    for (const amount of bad) {
      const r = await addTx(o.b, food, { amount });
      assert.equal(r.status, 400, `amount "${amount}" -> ${r.status} ${JSON.stringify(r.body)}`);
    }
    const good: [string, string][] = [
      ['0.01', '0.01'],
      ['999999999999.99', '999999999999.99'],
      ['5', '5.00'],
      ['5.5', '5.50'],
      ['007.50', '7.50'],
      ['100', '100.00'],
    ];
    for (const [amount, expected] of good) {
      const r = await addTx(o.b, food, { amount });
      assert.equal(r.status, 201, `amount "${amount}" -> ${JSON.stringify(r.body)}`);
      assert.equal(r.body.amount, expected);
    }
    const num = await o.b.call('POST', '/transactions', {
      body: txBody(food, { amount: 10 }),
      headers: { 'idempotency-key': key() },
    });
    assert.equal(num.status, 400, 'JSON numbers are rejected: money is a string');
  });

  test('dates: real calendar dates between 2000-01-01 and 2100-12-31 only', async () => {
    const o = await registerUser(ctx);
    const food = await catId(o.b, EXPENSE);
    for (const date of [
      '2026-02-30',
      '2026-02-29',
      '1999-12-31',
      '2101-01-01',
      '2026-13-01',
      '2026-00-10',
      '2026-11-31',
      '26-11-01',
      '2026/11/01',
      '2026-11-1',
      '',
      'today',
    ]) {
      const r = await addTx(o.b, food, { date });
      assert.equal(r.status, 400, `date "${date}" -> ${r.status}`);
    }
    for (const date of ['2028-02-29', '2000-01-01', '2100-12-31', '2026-12-31']) {
      const r = await addTx(o.b, food, { date });
      assert.equal(r.status, 201, `date "${date}" -> ${JSON.stringify(r.body)}`);
      assert.equal(r.body.date, date, 'date round-trips without timezone shift');
    }
  });

  test('field validation: description, method, type, unknown and missing fields', async () => {
    const o = await registerUser(ctx);
    const food = await catId(o.b, EXPENSE);
    assert.equal((await addTx(o.b, food, { description: '' })).status, 400);
    assert.equal((await addTx(o.b, food, { description: 'x'.repeat(201) })).status, 400);
    assert.equal((await addTx(o.b, food, { description: 'x'.repeat(200) })).status, 201);
    assert.equal(
      (await addTx(o.b, food, { description: '   ' })).status,
      400,
      'whitespace-only description is rejected',
    );
    assert.equal((await addTx(o.b, food, { method: 'Bitcoin' })).status, 400);
    assert.equal((await addTx(o.b, food, { type: 'transfer' })).status, 400);
    assert.equal(
      (await addTx(o.b, food, { householdId: o.householdId })).status,
      400,
      'tenant id in the body is refused',
    );
    assert.equal((await addTx(o.b, food, { createdByUserId: o.userId })).status, 400);
    assert.equal((await addTx(o.b, 'not-a-uuid')).status, 400);
    const missing = await o.b.call('POST', '/transactions', {
      body: { type: 'expense' },
      headers: { 'idempotency-key': key() },
    });
    assert.equal(missing.status, 400);
    assert.ok(missing.body.fieldErrors.length >= 3);
  });

  test('category must be an active category of the same type in this household (422)', async () => {
    const a = await registerUser(ctx);
    const b = await registerUser(ctx);
    const aFood = await catId(a.b, EXPENSE);
    const aSalary = await catId(a.b, INCOME);
    const bFood = await catId(b.b, EXPENSE);
    const foreign = await addTx(a.b, bFood);
    assert.equal(foreign.status, 422);
    assert.equal(foreign.body.code, 'invalid_category');
    assert.equal((await addTx(a.b, aSalary)).status, 422, 'income category on an expense');
    assert.equal(
      (await addTx(a.b, aFood, { type: 'income' })).status,
      422,
      'expense category on an income',
    );
    assert.equal((await addTx(a.b, '00000000-0000-4000-8000-000000000000')).status, 422);
    assert.equal((await addTx(a.b, aSalary, { type: 'income' })).status, 201);
  });
});

describe('idempotency', () => {
  test('missing or malformed Idempotency-Key is a 400', async () => {
    const o = await registerUser(ctx);
    const food = await catId(o.b, EXPENSE);
    const post = (headers: Record<string, string>) =>
      o.b.call('POST', '/transactions', { body: txBody(food), headers });
    assert.equal((await post({})).status, 400);
    assert.equal((await post({ 'idempotency-key': 'short' })).status, 400);
    assert.equal((await post({ 'idempotency-key': 'x'.repeat(65) })).status, 400);
    assert.equal((await post({ 'idempotency-key': 'has space in the key!!' })).status, 400);
    assert.equal((await post({ 'idempotency-key': key() })).status, 201);
  });

  test('same key + same body replays the original (200, same id); a different body is 422', async () => {
    const o = await registerUser(ctx);
    const food = await catId(o.b, EXPENSE);
    const k = key();
    const first = await addTx(o.b, food, { amount: '42.50' }, k);
    const again = await addTx(o.b, food, { amount: '42.50' }, k);
    assert.equal(first.status, 201);
    assert.equal(again.status, 200);
    assert.equal(again.body.id, first.body.id);
    const changed = await addTx(o.b, food, { amount: '42.51' }, k);
    assert.equal(changed.status, 422);
    assert.equal(changed.body.code, 'idempotency_key_reused');
    assert.equal(await ctx.db.transaction.count({ where: { householdId: o.householdId! } }), 1);
    // "10" and "10.00" are the same request.
    const k2 = key();
    const a = await addTx(o.b, food, { amount: '10' }, k2);
    const b = await addTx(o.b, food, { amount: '10.00' }, k2);
    assert.equal(b.body.id, a.body.id);
  });

  test('keys are scoped per user: another member may reuse the same key string', async () => {
    const h = await household(ctx);
    const food = await catId(h.owner.b, EXPENSE);
    const k = key();
    const a = await addTx(h.owner.b, food, {}, k);
    const b = await addTx(h.contributor.b, food, {}, k);
    assert.equal(a.status, 201);
    assert.equal(b.status, 201);
    assert.notEqual(a.body.id, b.body.id);
  });

  test('simultaneous POSTs with one key create exactly one row and one audit event', async () => {
    const o = await registerUser(ctx);
    const food = await catId(o.b, EXPENSE);
    const k = key();
    const results = await Promise.all(
      Array.from({ length: 10 }, () => addTx(o.b, food, { amount: '77.70' }, k)),
    );
    const statuses = results.map((r) => r.status).sort();
    assert.equal(results.filter((r) => r.status === 201).length, 1, statuses.join(','));
    assert.ok(
      results.every((r) => r.status === 201 || r.status === 200),
      statuses.join(','),
    );
    assert.equal(
      new Set(results.map((r) => r.body.id)).size,
      1,
      'every response refers to the same transaction',
    );
    assert.equal(await ctx.db.transaction.count({ where: { householdId: o.householdId! } }), 1);
    assert.equal(
      await ctx.db.auditEvent.count({
        where: { householdId: o.householdId!, action: 'transaction.create' },
      }),
      1,
    );
    assert.equal(await ctx.db.idempotencyKey.count({ where: { householdId: o.householdId! } }), 1);
  });

  test('an expired key (24 h) may be used again and creates a new transaction', async () => {
    const o = await registerUser(ctx);
    const food = await catId(o.b, EXPENSE);
    const k = key();
    const first = await addTx(o.b, food, { amount: '5.00' }, k);
    ctx.clock.advance(23 * 3600_000);
    o.b.accessToken = (await o.b.call('POST', '/auth/refresh', { csrf: true })).body.accessToken; // access tokens last 15 min
    assert.equal(
      (await addTx(o.b, food, { amount: '5.00' }, k)).body.id,
      first.body.id,
      'still a replay at 23 h',
    );
    ctx.clock.advance(2 * 3600_000); // 25 h after creation
    o.b.accessToken = (await o.b.call('POST', '/auth/refresh', { csrf: true })).body.accessToken;
    const reused = await addTx(o.b, food, { amount: '5.00' }, k);
    assert.equal(reused.status, 201);
    assert.notEqual(reused.body.id, first.body.id);
    assert.equal(await ctx.db.transaction.count({ where: { householdId: o.householdId! } }), 2);
  });

  test('replaying a key after the transaction was deleted does not resurrect it', async () => {
    const o = await registerUser(ctx);
    const food = await catId(o.b, EXPENSE);
    const k = key();
    const first = await addTx(o.b, food, {}, k);
    assert.equal((await o.b.call('DELETE', `/transactions/${first.body.id}`)).status, 204);
    const again = await addTx(o.b, food, {}, k);
    assert.ok(
      again.status === 404 || again.status === 409 || again.status === 422,
      `status ${again.status}`,
    );
    assert.equal(
      await ctx.db.transaction.count({ where: { householdId: o.householdId!, deletedAt: null } }),
      0,
    );
  });
});

describe('search, filters, ordering and pagination', () => {
  test('search treats % _ \\ quotes and unicode as literals (no wildcard expansion or injection)', async () => {
    const o = await registerUser(ctx);
    const food = await catId(o.b, EXPENSE);
    const descs = [
      '100% cash',
      'a_b match',
      'aXb decoy',
      'back\\slash',
      'O\'Neil "quoted"',
      'naïve café',
      'Plain text',
      'percent%sign',
    ];
    for (const description of descs) await mustAddTx(o.b, food, { description });
    const search = async (q: string) => {
      const r = await o.b.call('GET', `/transactions?q=${encodeURIComponent(q)}`);
      assert.equal(r.status, 200, `q=${q}: ${JSON.stringify(r.body)}`);
      return r.body.items.map((i: any) => i.description).sort();
    };
    assert.deepEqual(await search('%'), ['100% cash', 'percent%sign']);
    assert.deepEqual(await search('_'), ['a_b match']);
    assert.deepEqual(await search('a_b'), ['a_b match'], '_ must not match any single character');
    assert.deepEqual(await search('\\'), ['back\\slash']);
    assert.deepEqual(await search('%%'), []);
    assert.deepEqual(await search("'"), ['O\'Neil "quoted"']);
    assert.deepEqual(await search('"quoted"'), ['O\'Neil "quoted"']);
    assert.deepEqual(await search('CAFÉ'), ['naïve café']);
    assert.deepEqual(await search('PLAIN'), ['Plain text'], 'case-insensitive');
    assert.deepEqual(await search('100% c'), ['100% cash']);
    assert.deepEqual(await search("'; DROP TABLE transactions;--"), []);
    assert.deepEqual(await search('zzz-no-match'), []);
    assert.ok((await ctx.db.transaction.count()) >= descs.length, 'table still exists');
    assert.equal((await o.b.call('GET', `/transactions?q=${'x'.repeat(200)}`)).status, 200);
    assert.equal((await o.b.call('GET', `/transactions?q=${'x'.repeat(201)}`)).status, 400);
  });

  test('an empty q is treated as "no search", not an error', async () => {
    const o = await registerUser(ctx);
    const food = await catId(o.b, EXPENSE);
    await mustAddTx(o.b, food);
    const r = await o.b.call('GET', '/transactions?q=');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.total, 1);
  });

  test('date range is inclusive; type, category and search combine; from>to is 400', async () => {
    const o = await registerUser(ctx);
    const food = await catId(o.b, EXPENSE);
    const rent = await catId(o.b, 'Housing & rent');
    const salary = await catId(o.b, INCOME);
    await mustAddTx(o.b, food, { date: '2026-10-31', description: 'oct end' });
    await mustAddTx(o.b, food, { date: '2026-11-01', description: 'nov first' });
    await mustAddTx(o.b, rent, { date: '2026-11-15', description: 'rent nov' });
    await mustAddTx(o.b, food, { date: '2026-11-30', description: 'nov last' });
    await mustAddTx(o.b, food, { date: '2026-12-01', description: 'dec first' });
    await mustAddTx(o.b, salary, {
      type: 'income',
      date: '2026-11-15',
      description: 'salary nov',
      amount: '500.00',
    });
    const get = async (qs: string) => (await o.b.call('GET', `/transactions?${qs}`)).body;
    const names = (b: any) => b.items.map((i: any) => i.description).sort();
    assert.deepEqual(names(await get('from=2026-11-01&to=2026-11-30')), [
      'nov first',
      'nov last',
      'rent nov',
      'salary nov',
    ]);
    assert.deepEqual(names(await get('from=2026-11-01&to=2026-11-01')), ['nov first']);
    assert.deepEqual(names(await get('from=2026-11-30')), ['dec first', 'nov last']);
    assert.deepEqual(names(await get('to=2026-10-31')), ['oct end']);
    assert.deepEqual(names(await get('type=income')), ['salary nov']);
    assert.deepEqual(names(await get(`categoryId=${rent}`)), ['rent nov']);
    assert.deepEqual(
      names(await get(`type=expense&categoryId=${food}&q=nov&from=2026-11-01&to=2026-11-30`)),
      ['nov first', 'nov last'],
    );
    assert.equal(
      (await o.b.call('GET', '/transactions?from=2026-11-30&to=2026-11-01')).status,
      400,
    );
    assert.equal((await o.b.call('GET', '/transactions?from=2026-02-30')).status, 400);
    assert.equal((await o.b.call('GET', '/transactions?type=transfer')).status, 400);
    assert.equal((await o.b.call('GET', '/transactions?categoryId=zzz')).status, 400);
    assert.equal(
      (await o.b.call('GET', '/transactions?unknown=1')).status,
      400,
      'unknown query params are rejected',
    );
  });

  test('order is date desc, created desc, id desc, deterministic across pages; pagination bounds', async () => {
    const o = await registerUser(ctx);
    const food = await catId(o.b, EXPENSE);
    const ids: string[] = [];
    for (let i = 0; i < 7; i++)
      ids.push(
        (await mustAddTx(o.b, food, { date: '2026-11-10', description: `same day ${i}` })).id,
      );
    await mustAddTx(o.b, food, { date: '2026-11-20', description: 'newest day' });
    const all = (await o.b.call('GET', '/transactions?limit=100')).body.items.map((i: any) => i.id);
    assert.equal(all.length, 8);
    assert.equal(
      (await o.b.call('GET', '/transactions?limit=100')).body.items[0].description,
      'newest day',
    );
    assert.deepEqual(
      all.slice(1),
      [...ids].reverse(),
      'same-day rows come back newest-created first',
    );
    // Pages must partition the same ordering with no gaps or repeats.
    const paged: string[] = [];
    for (let page = 1; page <= 3; page++)
      paged.push(
        ...(await o.b.call('GET', `/transactions?limit=3&page=${page}`)).body.items.map(
          (i: any) => i.id,
        ),
      );
    assert.deepEqual(paged, all);
    const last = await o.b.call('GET', '/transactions?limit=3&page=3');
    assert.equal(last.body.items.length, 2);
    assert.equal(last.body.total, 8);
    const over = await o.b.call('GET', '/transactions?limit=3&page=4');
    assert.equal(over.status, 200);
    assert.deepEqual(over.body.items, []);
    assert.equal(over.body.total, 8);
    assert.equal((await o.b.call('GET', '/transactions?limit=100')).status, 200);
    for (const qs of [
      'limit=101',
      'limit=0',
      'page=0',
      'limit=abc',
      'page=-1',
      'limit=1.5',
      'page=99999999999999999999',
    ]) {
      assert.equal((await o.b.call('GET', `/transactions?${qs}`)).status, 400, qs);
    }
    const huge = await o.b.call('GET', '/transactions?page=900000000000&limit=100');
    assert.ok(
      huge.status === 200 || huge.status === 400,
      `huge page must not 500 (got ${huge.status})`,
    );
    const defaults = await o.b.call('GET', '/transactions');
    assert.equal(defaults.body.page, 1);
    assert.equal(defaults.body.limit, 25);
  });
});

describe('edit and delete', () => {
  test('PATCH changes mutable fields only; type is immutable; category must match the type', async () => {
    const o = await registerUser(ctx);
    const food = await catId(o.b, EXPENSE);
    const rent = await catId(o.b, 'Housing & rent');
    const salary = await catId(o.b, INCOME);
    const tx = await mustAddTx(o.b, food, { amount: '10.00' });
    const r = await o.b.call('PATCH', `/transactions/${tx.id}`, {
      body: {
        amount: '99.99',
        description: 'edited',
        categoryId: rent,
        method: 'Bank',
        date: '2026-11-20',
      },
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.amount, '99.99');
    assert.equal(r.body.categoryName, 'Housing & rent');
    assert.equal(r.body.date, '2026-11-20');
    assert.equal(
      (await o.b.call('PATCH', `/transactions/${tx.id}`, { body: { type: 'income' } })).body.code,
      'immutable_type',
    );
    assert.equal(
      (
        await o.b.call('PATCH', `/transactions/${tx.id}`, {
          body: { type: 'expense', description: 'same type is fine' },
        })
      ).status,
      200,
    );
    assert.equal(
      (await o.b.call('PATCH', `/transactions/${tx.id}`, { body: { categoryId: salary } })).status,
      422,
      'income category on an expense',
    );
    for (const body of [
      { amount: '0' },
      { amount: '' },
      { amount: '1.234' },
      { date: '2026-02-30' },
      { description: '' },
      { method: 'Bitcoin' },
      { householdId: o.householdId },
      { createdByUserId: o.userId },
    ]) {
      const res = await o.b.call('PATCH', `/transactions/${tx.id}`, { body });
      assert.equal(res.status, 400, `${JSON.stringify(body)} -> ${res.status}`);
    }
    const final = await o.b.call('GET', `/transactions/${tx.id}`);
    assert.equal(final.body.amount, '99.99', 'rejected patches changed nothing');
  });

  test('D05 own-entry rules: viewer cannot write; contributor only own; owner/admin any; canEdit reflects it', async () => {
    const h = await household(ctx);
    const food = await catId(h.owner.b, EXPENSE);
    const ownerTx = await mustAddTx(h.owner.b, food, { description: 'owner entry' });
    const contribTx = await mustAddTx(h.contributor.b, food, { description: 'contributor entry' });

    // Viewer: read only.
    assert.equal((await addTx(h.viewer.b, food)).status, 403);
    assert.equal(
      (
        await h.viewer.b.call('PATCH', `/transactions/${ownerTx.id}`, {
          body: { description: 'x' },
        })
      ).status,
      403,
    );
    assert.equal((await h.viewer.b.call('DELETE', `/transactions/${contribTx.id}`)).status, 403);
    const asViewer = await h.viewer.b.call('GET', '/transactions');
    assert.equal(asViewer.status, 200);
    assert.ok(asViewer.body.items.every((t: any) => t.canEdit === false));

    // Contributor: own only.
    const asContrib = await h.contributor.b.call('GET', '/transactions');
    assert.deepEqual(asContrib.body.items.map((t: any) => [t.description, t.canEdit]).sort(), [
      ['contributor entry', true],
      ['owner entry', false],
    ]);
    assert.equal(
      (
        await h.contributor.b.call('PATCH', `/transactions/${ownerTx.id}`, {
          body: { description: 'hijack' },
        })
      ).status,
      403,
    );
    assert.equal((await h.contributor.b.call('DELETE', `/transactions/${ownerTx.id}`)).status, 403);
    assert.equal(
      (
        await h.contributor.b.call('PATCH', `/transactions/${contribTx.id}`, {
          body: { description: 'mine edited' },
        })
      ).status,
      200,
    );

    // Owner and admin: anything.
    assert.equal(
      (
        await h.owner.b.call('PATCH', `/transactions/${contribTx.id}`, {
          body: { description: 'owner edited' },
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await h.admin.b.call('PATCH', `/transactions/${ownerTx.id}`, {
          body: { description: 'admin edited' },
        })
      ).status,
      200,
    );
    assert.equal((await h.admin.b.call('DELETE', `/transactions/${contribTx.id}`)).status, 204);
    assert.equal(
      (await h.contributor.b.call('DELETE', `/transactions/${contribTx.id}`)).status,
      404,
      'already deleted',
    );
    const own = await mustAddTx(h.contributor.b, food);
    assert.equal((await h.contributor.b.call('DELETE', `/transactions/${own.id}`)).status, 204);
  });

  test('linked records (source_id set) cannot be edited or deleted directly (422)', async () => {
    const o = await registerUser(ctx);
    const food = await catId(o.b, EXPENSE);
    const tx = await mustAddTx(o.b, food);
    await ctx.db
      .$executeRaw`UPDATE transactions SET source_type = 'bill_payment', source_id = gen_random_uuid() WHERE id = ${tx.id}::uuid`;
    const patch = await o.b.call('PATCH', `/transactions/${tx.id}`, { body: { description: 'x' } });
    assert.equal(patch.status, 422);
    assert.equal(patch.body.code, 'linked_record');
    assert.equal((await o.b.call('DELETE', `/transactions/${tx.id}`)).body.code, 'linked_record');
    assert.equal((await o.b.call('GET', `/transactions/${tx.id}`)).body.canEdit, false);
  });

  test('soft delete: hidden from read/list/budget/summary, row retained, audit has no description or amount', async () => {
    const o = await registerUser(ctx);
    const food = await catId(o.b, EXPENSE);
    await o.b.call('POST', '/budgets', {
      body: { categoryId: food, periodMonth: '2026-11-01', allocated: '100.00' },
    });
    const keep = await mustAddTx(o.b, food, { amount: '25.10', description: 'keep me' });
    const gone = await mustAddTx(o.b, food, { amount: '1.20', description: 'very private note' });
    const pre = await o.b.call('GET', '/reports/summary?from=2026-11-01&to=2026-11-30');
    assert.equal(pre.body.expenses, '26.30');
    assert.equal((await o.b.call('DELETE', `/transactions/${gone.id}`)).status, 204);
    assert.equal((await o.b.call('GET', `/transactions/${gone.id}`)).status, 404);
    assert.deepEqual(
      (await o.b.call('GET', '/transactions')).body.items.map((t: any) => t.id),
      [keep.id],
    );
    assert.equal((await o.b.call('DELETE', `/transactions/${gone.id}`)).status, 404);
    assert.equal(
      (await o.b.call('PATCH', `/transactions/${gone.id}`, { body: { description: 'x' } })).status,
      404,
    );
    const post = await o.b.call('GET', '/reports/summary?from=2026-11-01&to=2026-11-30');
    assert.equal(post.body.expenses, '25.10');
    assert.equal(post.body.net, '-25.10');
    const bud = await o.b.call('GET', '/budgets?periodMonth=2026-11-01');
    assert.equal(bud.body.items[0].spent, '25.10');
    const row = await ctx.db.transaction.findUniqueOrThrow({ where: { id: gone.id } });
    assert.ok(row.deletedAt && row.deletedByUserId === o.userId, 'retained with deletion metadata');
    const audit = await ctx.db.auditEvent.findMany({
      where: { householdId: o.householdId!, targetId: gone.id },
    });
    assert.deepEqual(audit.map((a) => a.action).sort(), [
      'transaction.create',
      'transaction.delete',
    ]);
    const dump = JSON.stringify(audit);
    assert.ok(
      !dump.includes('very private note') && !dump.includes('1.20'),
      'audit metadata is redacted',
    );
  });
});

describe('tenant isolation, revocation and entitlement', () => {
  test('foreign ids are 404 for read, patch and delete; foreign categories are 422; lists never leak', async () => {
    const a = await registerUser(ctx);
    const b = await registerUser(ctx);
    const aFood = await catId(a.b, EXPENSE);
    const bFood = await catId(b.b, EXPENSE);
    const bTx = await mustAddTx(b.b, bFood, { description: 'b only' });
    await mustAddTx(a.b, aFood, { description: 'a only' });
    assert.equal((await a.b.call('GET', `/transactions/${bTx.id}`)).status, 404);
    assert.equal(
      (await a.b.call('PATCH', `/transactions/${bTx.id}`, { body: { description: 'x' } })).status,
      404,
    );
    assert.equal((await a.b.call('DELETE', `/transactions/${bTx.id}`)).status, 404);
    assert.equal(
      (await a.b.call('PATCH', `/transactions/${bTx.id}`, { body: { categoryId: aFood } })).status,
      404,
    );
    const mine = await a.b.call('GET', '/transactions?limit=100');
    assert.deepEqual(
      mine.body.items.map((t: any) => t.description),
      ['a only'],
    );
    assert.equal(
      (await a.b.call('GET', `/transactions?categoryId=${bFood}`)).body.total,
      0,
      'filtering by a foreign category id reveals nothing',
    );
    const own = await mustAddTx(a.b, aFood);
    assert.equal(
      (await a.b.call('PATCH', `/transactions/${own.id}`, { body: { categoryId: bFood } })).status,
      422,
      'cannot move to a foreign category',
    );
    assert.equal(
      (await ctx.db.transaction.findUniqueOrThrow({ where: { id: bTx.id } })).deletedAt,
      null,
    );
  });

  test('a removed member with a live access token loses all finance access immediately', async () => {
    const o = await registerUser(ctx);
    const food = await catId(o.b, EXPENSE);
    const m = await addMember(ctx, o.b, 'contributor');
    assert.equal((await addTx(m.b, food)).status, 201);
    const row = await ctx.db.householdMember.findFirstOrThrow({
      where: { userId: m.userId, status: 'active' },
    });
    assert.equal((await o.b.call('DELETE', `/household/members/${row.id}`)).status, 204);
    for (const [method, path] of [
      ['GET', '/transactions'],
      ['GET', '/categories'],
      ['GET', '/budgets'],
      ['GET', '/reports/summary'],
    ] as const) {
      assert.equal((await m.b.call(method, path)).status, 403, `${method} ${path}`);
    }
    assert.equal((await addTx(m.b, food)).status, 403);
  });

  test('past_due allows reads but blocks writes (402); expired blocks finance reads and writes; status stays available', async () => {
    const o = await registerUser(ctx);
    const food = await catId(o.b, EXPENSE);
    const tx = await mustAddTx(o.b, food);
    const now = ctx.clock.now();
    await ctx.db.subscription.update({
      where: { householdId: o.householdId! },
      data: {
        status: 'active',
        planCode: 'monthly',
        currentPeriodStart: new Date(now.getTime() - 30 * 86_400_000),
        currentPeriodEnd: new Date(now.getTime() - 86_400_000),
      },
    });
    assert.equal((await o.b.call('GET', '/transactions')).status, 200);
    assert.equal((await o.b.call('GET', '/budgets')).status, 200);
    assert.equal((await o.b.call('GET', '/reports/summary')).status, 200);
    assert.equal((await o.b.call('GET', '/categories')).status, 200);
    assert.equal((await addTx(o.b, food)).body.code, 'subscription_restricted');
    assert.equal(
      (await o.b.call('PATCH', `/transactions/${tx.id}`, { body: { description: 'x' } })).status,
      402,
    );
    assert.equal((await o.b.call('DELETE', `/transactions/${tx.id}`)).status, 402);
    assert.equal(
      (await o.b.call('POST', '/categories', { body: { name: 'blocked', type: 'expense' } }))
        .status,
      402,
    );
    assert.equal(
      (
        await o.b.call('POST', '/budgets', {
          body: { categoryId: food, periodMonth: '2026-11-01', allocated: '1.00' },
        })
      ).status,
      402,
    );

    await ctx.db.subscription.update({
      where: { householdId: o.householdId! },
      data: { status: 'expired' },
    });
    for (const path of [
      '/transactions',
      '/budgets',
      '/reports/summary',
      '/categories',
      `/transactions/${tx.id}`,
    ]) {
      assert.equal((await o.b.call('GET', path)).status, 402, path);
    }
    assert.equal((await addTx(o.b, food)).status, 402);
    assert.equal((await o.b.call('GET', '/billing/status')).body.entitlement.status, 'expired');
    assert.equal((await o.b.call('GET', '/users/me')).status, 200);
    assert.equal((await o.b.call('GET', '/households')).status, 200);
  });

  test('unauthenticated requests to every finance route are 401', async () => {
    const b = ctx.browser();
    for (const [m, p] of [
      ['GET', '/categories'],
      ['POST', '/categories'],
      ['GET', '/transactions'],
      ['POST', '/transactions'],
      ['GET', '/transactions/00000000-0000-4000-8000-000000000000'],
      ['GET', '/budgets'],
      ['POST', '/budgets'],
      ['GET', '/reports/summary'],
    ] as const) {
      assert.equal(
        (await b.call(m, p, { body: m === 'POST' ? {} : undefined })).status,
        401,
        `${m} ${p}`,
      );
    }
  });
});
