/* eslint-disable @typescript-eslint/no-explicit-any -- parsing arbitrary JSON bodies in tests */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { registerUser, startApp } from './harness.js';
import type { Ctx } from './harness.js';
import {
  addMember,
  addTx,
  categories,
  catId,
  EXPENSE,
  household,
  INCOME,
} from './finance-helpers.js';

/** Requires real PostgreSQL + Redis (pnpm services:up), DATABASE_URL and REDIS_URL exported. */
let ctx: Ctx;
before(async () => {
  ctx = await startApp();
});
after(async () => {
  await ctx.close();
});

describe('default categories', () => {
  test('a new owner household gets exactly 15 expense + 8 income categories; invitees seed nothing', async () => {
    const owner = await registerUser(ctx);
    const list = await categories(owner.b);
    assert.equal(list.filter((c) => c.type === 'expense').length, 15);
    assert.equal(list.filter((c) => c.type === 'income').length, 8);
    assert.equal(list.length, 23);
    assert.ok(list.every((c) => c.archivedAt === null));

    const before = await ctx.db.category.count();
    const member = await addMember(ctx, owner.b, 'contributor');
    assert.equal(
      await ctx.db.category.count(),
      before,
      'invitation signup/accept seeds no categories',
    );
    assert.equal((await categories(member.b)).length, 23, 'member sees the household categories');
    assert.equal(await ctx.db.category.count({ where: { householdId: owner.householdId! } }), 23);
  });

  test('the migration backfill gives an old household its 23 categories and is idempotent', async () => {
    const owner = await registerUser(ctx);
    // Simulate a household created before Phase 2: no categories.
    const old = await ctx.db.household.create({
      data: { name: 'Legacy', ownerUserId: owner.userId },
    });
    assert.equal(await ctx.db.category.count({ where: { householdId: old.id } }), 0);
    const sql = readFileSync(
      new URL(
        '../../../../packages/db/prisma/migrations/20261130190000_core_finance/migration.sql',
        import.meta.url,
      ),
      'utf8',
    );
    const start = sql.indexOf('INSERT INTO categories');
    const end =
      sql.indexOf('ON CONFLICT (household_id,type,name_key) DO NOTHING;') +
      'ON CONFLICT (household_id,type,name_key) DO NOTHING;'.length;
    assert.ok(start > 0 && end > start, 'backfill statement located in migration');
    const backfill = sql.slice(start, end);
    await ctx.db.$executeRawUnsafe(backfill);
    assert.equal(await ctx.db.category.count({ where: { householdId: old.id } }), 23);
    await ctx.db.$executeRawUnsafe(backfill);
    assert.equal(
      await ctx.db.category.count({ where: { householdId: old.id } }),
      23,
      'second run adds nothing',
    );
    assert.equal(
      await ctx.db.category.count({ where: { householdId: owner.householdId! } }),
      23,
      'existing households untouched',
    );
  });
});

describe('category rules', () => {
  test('names are normalised (case, outer and repeated inner spaces) and unique per household and type', async () => {
    const a = await registerUser(ctx);
    const b = await registerUser(ctx);
    const created = await a.b.call('POST', '/categories', {
      body: { name: 'Pet   care', type: 'expense' },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.name, 'Pet care', 'stored trimmed with inner spaces collapsed');
    for (const dup of [' pet care ', 'PET CARE', 'Pet\t care']) {
      const r = await a.b.call('POST', '/categories', { body: { name: dup, type: 'expense' } });
      assert.equal(r.status, 409, `duplicate "${dup}"`);
    }
    assert.equal(
      (await a.b.call('POST', '/categories', { body: { name: 'Pet care', type: 'income' } }))
        .status,
      201,
      'same name, other type is allowed',
    );
    assert.equal(
      (await b.b.call('POST', '/categories', { body: { name: 'Pet care', type: 'expense' } }))
        .status,
      201,
      'other household may reuse the name',
    );
    // Name length and blank names.
    assert.equal(
      (await a.b.call('POST', '/categories', { body: { name: 'x'.repeat(61), type: 'expense' } }))
        .status,
      400,
    );
    assert.equal(
      (await a.b.call('POST', '/categories', { body: { name: '   ', type: 'expense' } })).status,
      400,
    );
    assert.equal(
      (await a.b.call('POST', '/categories', { body: { name: 'ok', type: 'transfer' } })).status,
      400,
    );
  });

  test('unicode and non-breaking-space names never cause a server error', async () => {
    const a = await registerUser(ctx);
    for (const name of [
      'İstanbul trip',
      'Éducation extra',
      'Café Bar',
      'ΣΑΣ',
      'straße',
      '日本語',
      'tab\there',
      'emoji 🙂',
    ]) {
      const r = await a.b.call('POST', '/categories', { body: { name, type: 'expense' } });
      assert.ok(
        r.status === 201 || r.status === 409,
        `"${name}" -> ${r.status} ${JSON.stringify(r.body)}`,
      );
    }
  });

  test('responses expose only the public category shape (no tenant id or internal key)', async () => {
    const a = await registerUser(ctx);
    const list = await categories(a.b);
    for (const c of list) {
      assert.deepEqual(Object.keys(c).sort(), [
        'archivedAt',
        'createdAt',
        'id',
        'name',
        'type',
        'updatedAt',
      ]);
    }
    const created = await a.b.call('POST', '/categories', {
      body: { name: 'Shape check', type: 'expense' },
    });
    assert.ok(!('householdId' in created.body) && !('nameKey' in created.body));
    const patched = await a.b.call('PATCH', `/categories/${created.body.id}`, {
      body: { name: 'Shape check 2' },
    });
    assert.ok(!('householdId' in patched.body) && !('nameKey' in patched.body));
  });

  test('archiving hides by default, blocks new use, keeps history; restore works; type is immutable', async () => {
    const a = await registerUser(ctx);
    const created = await a.b.call('POST', '/categories', {
      body: { name: 'Gym', type: 'expense' },
    });
    const gym = created.body.id;
    const tx = await addTx(a.b, gym, { description: 'Gym fee' });
    assert.equal(tx.status, 201);

    const arch = await a.b.call('PATCH', `/categories/${gym}`, { body: { archived: true } });
    assert.equal(arch.status, 200);
    assert.ok(arch.body.archivedAt);
    assert.ok(!(await categories(a.b, false)).some((c) => c.id === gym), 'hidden by default');
    assert.ok(
      (await categories(a.b, true)).some((c) => c.id === gym),
      'visible with includeArchived',
    );

    assert.equal(
      (await addTx(a.b, gym)).status,
      422,
      'cannot add new transactions to an archived category',
    );
    const bud = await a.b.call('POST', '/budgets', {
      body: { categoryId: gym, periodMonth: '2026-11-01', allocated: '100.00' },
    });
    assert.equal(bud.status, 422, 'cannot budget an archived category');

    const hist = await a.b.call('GET', `/transactions/${tx.body.id}`);
    assert.equal(hist.status, 200);
    assert.equal(hist.body.categoryName, 'Gym', 'history keeps its category');
    const listed = await a.b.call('GET', `/transactions?categoryId=${gym}`);
    assert.equal(listed.body.total, 1);

    const restored = await a.b.call('PATCH', `/categories/${gym}`, { body: { archived: false } });
    assert.equal(restored.body.archivedAt, null);
    assert.equal((await addTx(a.b, gym)).status, 201);

    assert.equal(
      (await a.b.call('PATCH', `/categories/${gym}`, { body: { type: 'income' } })).status,
      400,
      'type is immutable',
    );
    assert.equal(
      (await a.b.call('PATCH', `/categories/${gym}`, { body: { name: '' } })).status,
      400,
    );
  });

  test('renaming updates the displayed name on existing transactions and cannot collide', async () => {
    const a = await registerUser(ctx);
    const created = await a.b.call('POST', '/categories', {
      body: { name: 'Hobbies', type: 'expense' },
    });
    const tx = await addTx(a.b, created.body.id);
    const r = await a.b.call('PATCH', `/categories/${created.body.id}`, {
      body: { name: '  Crafts   & hobbies ' },
    });
    assert.equal(r.status, 200);
    assert.equal(r.body.name, 'Crafts & hobbies');
    assert.equal(
      (await a.b.call('GET', `/transactions/${tx.body.id}`)).body.categoryName,
      'Crafts & hobbies',
    );
    const clash = await a.b.call('PATCH', `/categories/${created.body.id}`, {
      body: { name: 'education' },
    });
    assert.equal(clash.status, 409, 'collides with default "Education"');
    // Renaming to its own current name is not a conflict.
    assert.equal(
      (
        await a.b.call('PATCH', `/categories/${created.body.id}`, {
          body: { name: 'crafts & hobbies' },
        })
      ).status,
      200,
    );
  });

  test('only owner/admin may change categories; everyone may read; other tenants are 404', async () => {
    const h = await household(ctx);
    const other = await registerUser(ctx);
    const foodId = await catId(h.owner.b, EXPENSE);
    for (const who of [h.contributor, h.viewer]) {
      assert.equal((await who.b.call('GET', '/categories')).status, 200);
      assert.equal(
        (await who.b.call('POST', '/categories', { body: { name: 'Nope', type: 'expense' } }))
          .status,
        403,
      );
      assert.equal(
        (await who.b.call('PATCH', `/categories/${foodId}`, { body: { archived: true } })).status,
        403,
      );
    }
    assert.equal(
      (
        await h.admin.b.call('POST', '/categories', {
          body: { name: 'Admin made', type: 'income' },
        })
      ).status,
      201,
    );
    assert.equal(
      (await other.b.call('PATCH', `/categories/${foodId}`, { body: { archived: true } })).status,
      404,
    );
    assert.equal(
      (await ctx.db.category.findUniqueOrThrow({ where: { id: foodId } })).archivedAt,
      null,
    );
    assert.equal(
      (await other.b.call('PATCH', `/categories/not-a-uuid`, { body: { archived: true } })).status,
      400,
    );
  });

  test('category changes are audited without names', async () => {
    const a = await registerUser(ctx);
    const created = await a.b.call('POST', '/categories', {
      body: { name: 'Secret hobby', type: 'expense' },
    });
    await a.b.call('PATCH', `/categories/${created.body.id}`, { body: { archived: true } });
    const events = await ctx.db.auditEvent.findMany({
      where: { householdId: a.householdId!, targetId: created.body.id },
    });
    assert.deepEqual(events.map((e) => e.action).sort(), ['category.archive', 'category.create']);
    assert.ok(!JSON.stringify(events).includes('Secret hobby'));
  });
});

describe('database constraints (bypassing the API)', () => {
  const rejects = (p: Promise<unknown>, re: RegExp) => assert.rejects(p, re);

  test('a transaction cannot reference another household category or a category of the wrong type', async () => {
    const a = await registerUser(ctx);
    const b = await registerUser(ctx);
    const aExpense = await ctx.db.category.findFirstOrThrow({
      where: { householdId: a.householdId!, type: 'expense' },
    });
    const aIncome = await ctx.db.category.findFirstOrThrow({
      where: { householdId: a.householdId!, type: 'income' },
    });
    const bExpense = await ctx.db.category.findFirstOrThrow({
      where: { householdId: b.householdId!, type: 'expense' },
    });
    const base = {
      householdId: a.householdId!,
      createdByUserId: a.userId,
      date: new Date('2026-11-01T00:00:00Z'),
      description: 'x',
      method: 'Cash',
      amount: '5.00',
    };

    await ctx.db.transaction.create({
      data: { ...base, categoryId: aExpense.id, type: 'expense' },
    }); // control: valid
    await rejects(
      ctx.db.transaction.create({ data: { ...base, categoryId: bExpense.id, type: 'expense' } }),
      /foreign key|violates|Foreign/i,
    );
    await rejects(
      ctx.db.transaction.create({ data: { ...base, categoryId: aIncome.id, type: 'expense' } }),
      /foreign key|violates|Foreign/i,
    );
    await rejects(
      ctx.db.transaction.create({ data: { ...base, categoryId: aExpense.id, type: 'income' } }),
      /foreign key|violates|Foreign/i,
    );
  });

  test('a budget can only target an expense category of the same household', async () => {
    const a = await registerUser(ctx);
    const b = await registerUser(ctx);
    const aExpense = await ctx.db.category.findFirstOrThrow({
      where: { householdId: a.householdId!, type: 'expense' },
    });
    const aIncome = await ctx.db.category.findFirstOrThrow({
      where: { householdId: a.householdId!, type: 'income' },
    });
    const bExpense = await ctx.db.category.findFirstOrThrow({
      where: { householdId: b.householdId!, type: 'expense' },
    });
    const base = {
      householdId: a.householdId!,
      periodMonth: new Date('2026-11-01T00:00:00Z'),
      allocated: '100.00',
      createdByUserId: a.userId,
    };
    await ctx.db.budget.create({ data: { ...base, categoryId: aExpense.id } }); // control
    await rejects(
      ctx.db.budget.create({ data: { ...base, categoryId: aIncome.id } }),
      /foreign key|violates|Foreign/i,
    );
    await rejects(
      ctx.db.budget.create({ data: { ...base, categoryId: bExpense.id } }),
      /foreign key|violates|Foreign/i,
    );
  });

  test('CHECK constraints reject bad money, dates, names and methods; budgets are unique per category+month', async () => {
    const a = await registerUser(ctx);
    const cat = await ctx.db.category.findFirstOrThrow({
      where: { householdId: a.householdId!, type: 'expense' },
    });
    const tx = (over: Record<string, unknown>) =>
      ctx.db.transaction.create({
        data: {
          householdId: a.householdId!,
          categoryId: cat.id,
          type: 'expense',
          createdByUserId: a.userId,
          date: new Date('2026-11-01T00:00:00Z'),
          description: 'x',
          method: 'Cash',
          amount: '1.00',
          ...over,
        } as any,
      });
    await rejects(tx({ amount: '0.00' }), /check|constraint/i);
    await rejects(tx({ amount: '-1.00' }), /check|constraint/i);
    await rejects(tx({ description: '' }), /check|constraint/i);
    await rejects(tx({ description: 'y'.repeat(201) }), /check|constraint/i);
    await rejects(tx({ method: 'Bitcoin' }), /check|constraint/i);
    await rejects(tx({ amount: '1234567890123.00' }), /out of range|overflow|numeric|value/i);

    const bud = (over: Record<string, unknown>) =>
      ctx.db.budget.create({
        data: {
          householdId: a.householdId!,
          categoryId: cat.id,
          createdByUserId: a.userId,
          periodMonth: new Date('2026-12-01T00:00:00Z'),
          allocated: '10.00',
          ...over,
        } as any,
      });
    await rejects(bud({ allocated: '-0.01' }), /check|constraint/i);
    await rejects(bud({ periodMonth: new Date('2026-12-02T00:00:00Z') }), /check|constraint/i);
    await bud({}); // control
    await rejects(bud({}), /unique|Unique/i);
    await ctx.db.budget.create({
      data: {
        householdId: a.householdId!,
        categoryId: cat.id,
        createdByUserId: a.userId,
        periodMonth: new Date('2027-01-01T00:00:00Z'),
        allocated: '0.00',
      },
    }); // zero allocation allowed

    await rejects(
      ctx.db
        .$executeRaw`INSERT INTO categories (household_id, name, name_key, type) VALUES (${a.householdId!}::uuid, 'Mismatch', 'something else', 'expense')`,
      /check|constraint/i,
    );
    await rejects(
      ctx.db
        .$executeRaw`INSERT INTO categories (household_id, name, name_key, type) VALUES (${a.householdId!}::uuid, '', '', 'expense')`,
      /check|constraint/i,
    );
  });

  test('integrity queries from the test guide return no violations after a mixed scenario', async () => {
    const h = await household(ctx);
    const food = await catId(h.owner.b, EXPENSE);
    const salary = await catId(h.owner.b, INCOME);
    await addTx(h.owner.b, food, { amount: '25.10' });
    await addTx(h.contributor.b, food, { amount: '1.20' });
    await addTx(h.owner.b, salary, { type: 'income', amount: '100.00' });
    await h.owner.b.call('POST', '/budgets', {
      body: { categoryId: food, periodMonth: '2026-11-01', allocated: '50.00' },
    });
    const q = async (sql: string) => (await ctx.db.$queryRawUnsafe<any[]>(sql)).length;
    const hid = h.householdId;
    assert.equal(
      await q(
        `SELECT t.id FROM transactions t LEFT JOIN categories c ON (c.household_id,c.id,c.type)=(t.household_id,t.category_id,t.type) WHERE c.id IS NULL AND t.household_id='${hid}'`,
      ),
      0,
    );
    assert.equal(
      await q(
        `SELECT b.id FROM budgets b LEFT JOIN categories c ON (c.household_id,c.id,c.type)=(b.household_id,b.category_id,b.category_type) WHERE c.id IS NULL AND b.household_id='${hid}'`,
      ),
      0,
    );
    assert.equal(await q(`SELECT id FROM transactions WHERE amount<=0`), 0);
    assert.equal(
      await q(`SELECT id FROM budgets WHERE allocated<0 OR extract(day from period_month)<>1`),
      0,
    );
    assert.equal(
      await q(
        `SELECT household_id FROM budgets GROUP BY household_id,category_id,period_month HAVING count(*)>1`,
      ),
      0,
    );
    const sums = await ctx.db.$queryRawUnsafe<any[]>(
      `SELECT type::text, sum(amount)::text AS total FROM transactions WHERE household_id='${hid}' AND deleted_at IS NULL GROUP BY type ORDER BY type`,
    );
    assert.deepEqual(
      sums.map((s) => [s.type, s.total]),
      [
        ['expense', '26.30'],
        ['income', '100.00'],
      ],
    );
  });
});

test('randomUUID sanity (guards the helper imports)', () =>
  assert.match(randomUUID(), /^[0-9a-f-]{36}$/));
