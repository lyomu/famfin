/* eslint-disable @typescript-eslint/no-explicit-any -- parsing arbitrary JSON bodies in tests */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { registerUser, startApp } from './harness.js';
import type { Ctx } from './harness.js';
import { addTx, catId, EXPENSE, household, INCOME, mustAddTx } from './finance-helpers.js';

/** Requires real PostgreSQL + Redis (pnpm services:up), DATABASE_URL and REDIS_URL exported. */
let ctx: Ctx;
before(async () => {
  ctx = await startApp({ SWAGGER_ENABLED: 'true' });
});
after(async () => {
  await ctx.close();
});

/** Sets the clock FIRST, then registers, so tokens, sessions and the trial are consistent with it. */
async function owner(at = '2026-11-15T09:00:00Z') {
  ctx.clock.set(at);
  return registerUser(ctx);
}
const budget = (categoryId: string, over: Record<string, unknown> = {}) => ({
  categoryId,
  periodMonth: '2026-11-01',
  allocated: '2000.00',
  ...over,
});

describe('budget math', () => {
  test('usage is derived on the server as exact decimal strings', async () => {
    const o = await owner();
    const food = await catId(o.b, EXPENSE);
    await mustAddTx(o.b, food, { amount: '1250.00' });
    const r = await o.b.call('POST', '/budgets', { body: budget(food) });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.deepEqual(
      {
        allocated: r.body.allocated,
        spent: r.body.spent,
        remaining: r.body.remaining,
        percentUsed: r.body.percentUsed,
        over: r.body.over,
        periodMonth: r.body.periodMonth,
      },
      {
        allocated: '2000.00',
        spent: '1250.00',
        remaining: '750.00',
        percentUsed: '62.5',
        over: false,
        periodMonth: '2026-11-01',
      },
    );
    const list = await o.b.call('GET', '/budgets?periodMonth=2026-11-01');
    assert.deepEqual(list.body.totals, {
      allocated: '2000.00',
      spent: '1250.00',
      remaining: '750.00',
    });
    assert.equal(list.body.items.length, 1);
  });

  test('over-budget, zero allocation and rounding', async () => {
    const o = await owner();
    const food = await catId(o.b, EXPENSE);
    const rent = await catId(o.b, 'Housing & rent');
    const fuel = await catId(o.b, 'Transport & fuel');
    await mustAddTx(o.b, food, { amount: '150.55' });
    await mustAddTx(o.b, rent, { amount: '1.00' });
    await mustAddTx(o.b, fuel, { amount: '30.00' });
    const over = await o.b.call('POST', '/budgets', {
      body: budget(food, { allocated: '100.00' }),
    });
    assert.equal(over.body.percentUsed, '150.6', '150.55% rounds half-up to one decimal');
    assert.equal(over.body.remaining, '-50.55');
    assert.equal(over.body.over, true);
    const third = await o.b.call('POST', '/budgets', { body: budget(rent, { allocated: '3.00' }) });
    assert.equal(third.body.percentUsed, '33.3');
    const zero = await o.b.call('POST', '/budgets', { body: budget(fuel, { allocated: '0' }) });
    assert.equal(zero.status, 201);
    assert.equal(zero.body.allocated, '0.00');
    assert.equal(zero.body.percentUsed, '0.0', 'no divide-by-zero');
    assert.equal(zero.body.over, true, 'spending against a zero allocation is over');
    assert.equal(zero.body.remaining, '-30.00');
    const exact = await o.b.call('POST', '/budgets', {
      body: budget(await catId(o.b, 'Education'), { allocated: '100.00' }),
    });
    assert.equal(exact.body.percentUsed, '0.0');
    assert.equal(exact.body.over, false);
  });

  test('counts only non-deleted EXPENSES of the matching category inside the calendar month (inclusive ends)', async () => {
    const o = await owner();
    const food = await catId(o.b, EXPENSE);
    const rent = await catId(o.b, 'Housing & rent');
    const salary = await catId(o.b, INCOME);
    await mustAddTx(o.b, food, { date: '2026-10-31', amount: '1.00' }); // day before
    await mustAddTx(o.b, food, { date: '2026-11-01', amount: '2.00' }); // first day
    await mustAddTx(o.b, food, { date: '2026-11-30', amount: '4.00' }); // last day
    await mustAddTx(o.b, food, { date: '2026-12-01', amount: '8.00' }); // day after
    await mustAddTx(o.b, rent, { date: '2026-11-15', amount: '16.00' }); // other category
    await mustAddTx(o.b, salary, { type: 'income', date: '2026-11-15', amount: '32.00' }); // income
    const gone = await mustAddTx(o.b, food, { date: '2026-11-10', amount: '64.00' });
    await o.b.call('DELETE', `/transactions/${gone.id}`);
    const b = await o.b.call('POST', '/budgets', { body: budget(food) });
    assert.equal(b.body.spent, '6.00');
    const oct = await o.b.call('POST', '/budgets', {
      body: budget(food, { periodMonth: '2026-10-01' }),
    });
    assert.equal(oct.body.spent, '1.00');
    const dec = await o.b.call('POST', '/budgets', {
      body: budget(food, { periodMonth: '2026-12-01' }),
    });
    assert.equal(dec.body.spent, '8.00');
    const novList = await o.b.call('GET', '/budgets?periodMonth=2026-11-01');
    assert.equal(novList.body.items.length, 1, 'only the requested month is listed');
    assert.equal(novList.body.totals.spent, '6.00');
  });

  test('editing a transaction date/amount/category moves budget usage accordingly', async () => {
    const o = await owner();
    const food = await catId(o.b, EXPENSE);
    const rent = await catId(o.b, 'Housing & rent');
    const tx = await mustAddTx(o.b, food, { date: '2026-11-10', amount: '10.00' });
    const bf = await o.b.call('POST', '/budgets', { body: budget(food) });
    const br = await o.b.call('POST', '/budgets', { body: budget(rent) });
    assert.equal((await o.b.call('GET', `/budgets/${bf.body.id}`)).body.spent, '10.00');
    await o.b.call('PATCH', `/transactions/${tx.id}`, {
      body: { amount: '12.34', categoryId: rent },
    });
    assert.equal((await o.b.call('GET', `/budgets/${bf.body.id}`)).body.spent, '0.00');
    assert.equal((await o.b.call('GET', `/budgets/${br.body.id}`)).body.spent, '12.34');
    await o.b.call('PATCH', `/transactions/${tx.id}`, { body: { date: '2026-12-02' } });
    assert.equal((await o.b.call('GET', `/budgets/${br.body.id}`)).body.spent, '0.00');
  });
});

describe('budget rules', () => {
  test('validation: month, amount, category kind/state/tenant', async () => {
    const a = await owner();
    const b = await owner();
    const food = await catId(a.b, EXPENSE);
    const salary = await catId(a.b, INCOME);
    const bFood = await catId(b.b, EXPENSE);
    const post = (body: object) => a.b.call('POST', '/budgets', { body });
    for (const periodMonth of [
      '2026-11-02',
      '2026-11-31',
      '2026-13-01',
      '2026-11',
      '',
      '1999-12-01',
      '2101-01-01',
      'next month',
    ]) {
      assert.equal(
        (await post(budget(food, { periodMonth }))).status,
        400,
        `periodMonth "${periodMonth}"`,
      );
    }
    for (const allocated of ['-1', '-0.01', '1.234', '', 'abc', '1e3', '1234567890123']) {
      assert.equal(
        (await post(budget(food, { allocated }))).status,
        400,
        `allocated "${allocated}"`,
      );
    }
    assert.equal((await post(budget(salary))).status, 422, 'income category');
    assert.equal((await post(budget(bFood))).status, 422, 'foreign category');
    assert.equal((await post(budget('00000000-0000-4000-8000-000000000000'))).status, 422);
    assert.equal(
      (await post({ categoryId: food, periodMonth: '2026-11-01' })).status,
      400,
      'missing allocated',
    );
    assert.equal(
      (await post(budget(food, { householdId: a.householdId }))).status,
      400,
      'tenant id in body refused',
    );
    assert.equal((await post(budget(food))).status, 201);
    assert.equal((await a.b.call('GET', '/budgets?periodMonth=2026-11-15')).status, 400);
    assert.equal((await a.b.call('GET', '/budgets?periodMonth=garbage')).status, 400);
    assert.equal((await a.b.call('GET', '/budgets?other=1')).status, 400);
  });

  test('the upper date boundary 2100-12 works and 2101-01 is rejected', async () => {
    const o = await owner();
    const food = await catId(o.b, EXPENSE);
    const last = await o.b.call('POST', '/budgets', {
      body: budget(food, { periodMonth: '2100-12-01' }),
    });
    assert.equal(last.status, 201, JSON.stringify(last.body));
    await mustAddTx(o.b, food, { date: '2100-12-31', amount: '3.00' });
    assert.equal(
      (await o.b.call('GET', `/budgets/${last.body.id}`)).body.spent,
      '3.00',
      'last day of 2100 is inside the month',
    );
    const list = await o.b.call('GET', '/budgets?periodMonth=2100-12-01');
    assert.equal(list.status, 200);
    assert.equal(list.body.items[0].spent, '3.00');
    assert.equal((await o.b.call('GET', '/budgets?periodMonth=2101-01-01')).status, 400);
    const first = await o.b.call('POST', '/budgets', {
      body: budget(food, { periodMonth: '2000-01-01' }),
    });
    assert.equal(first.status, 201);
  });

  test('one budget per category per month: duplicate is 409, even when simultaneous', async () => {
    const o = await owner();
    const food = await catId(o.b, EXPENSE);
    assert.equal((await o.b.call('POST', '/budgets', { body: budget(food) })).status, 201);
    assert.equal(
      (await o.b.call('POST', '/budgets', { body: budget(food, { allocated: '1.00' }) })).status,
      409,
    );
    assert.equal(
      (await o.b.call('POST', '/budgets', { body: budget(food, { periodMonth: '2026-12-01' }) }))
        .status,
      201,
      'other month is fine',
    );
    const rent = await catId(o.b, 'Housing & rent');
    const results = await Promise.all(
      Array.from({ length: 8 }, () => o.b.call('POST', '/budgets', { body: budget(rent) })),
    );
    assert.equal(
      results.filter((r) => r.status === 201).length,
      1,
      results.map((r) => r.status).join(','),
    );
    assert.equal(results.filter((r) => r.status === 409).length, 7);
    assert.equal(
      await ctx.db.budget.count({ where: { householdId: o.householdId!, categoryId: rent } }),
      1,
    );
  });

  test('patch and delete: allocation changes, audited, other tenants 404', async () => {
    const a = await owner();
    const b = await owner();
    const food = await catId(a.b, EXPENSE);
    const created = await a.b.call('POST', '/budgets', { body: budget(food) });
    const id = created.body.id;
    const patched = await a.b.call('PATCH', `/budgets/${id}`, { body: { allocated: '500.50' } });
    assert.equal(patched.status, 200);
    assert.equal(patched.body.allocated, '500.50');
    assert.equal(
      (await a.b.call('PATCH', `/budgets/${id}`, { body: { allocated: '-1' } })).status,
      400,
    );
    assert.equal(
      (await a.b.call('PATCH', `/budgets/${id}`, { body: { allocated: '1', categoryId: food } }))
        .status,
      400,
      'category is immutable',
    );
    assert.equal((await b.b.call('GET', `/budgets/${id}`)).status, 404);
    assert.equal(
      (await b.b.call('PATCH', `/budgets/${id}`, { body: { allocated: '1.00' } })).status,
      404,
    );
    assert.equal((await b.b.call('DELETE', `/budgets/${id}`)).status, 404);
    assert.equal((await a.b.call('DELETE', `/budgets/${id}`)).status, 204);
    assert.equal((await a.b.call('GET', `/budgets/${id}`)).status, 404);
    assert.equal((await a.b.call('DELETE', `/budgets/${id}`)).status, 404);
    const actions = (
      await ctx.db.auditEvent.findMany({ where: { householdId: a.householdId!, targetId: id } })
    )
      .map((e) => e.action)
      .sort();
    assert.deepEqual(actions, ['budget.create', 'budget.delete', 'budget.update']);
    assert.equal((await b.b.call('GET', '/budgets?periodMonth=2026-11-01')).body.items.length, 0);
  });

  test('only owner/admin may write budgets; everyone may read', async () => {
    const h = await household(ctx);
    const food = await catId(h.owner.b, EXPENSE);
    const created = await h.admin.b.call('POST', '/budgets', { body: budget(food) });
    assert.equal(created.status, 201, 'administrator may create');
    for (const who of [h.contributor, h.viewer]) {
      assert.equal((await who.b.call('GET', '/budgets?periodMonth=2026-11-01')).status, 200);
      assert.equal((await who.b.call('GET', `/budgets/${created.body.id}`)).status, 200);
      assert.equal(
        (
          await who.b.call('POST', '/budgets', {
            body: budget(food, { periodMonth: '2027-01-01' }),
          })
        ).status,
        403,
      );
      assert.equal(
        (await who.b.call('PATCH', `/budgets/${created.body.id}`, { body: { allocated: '9.00' } }))
          .status,
        403,
      );
      assert.equal((await who.b.call('DELETE', `/budgets/${created.body.id}`)).status, 403);
    }
    assert.equal(
      (
        await h.owner.b.call('PATCH', `/budgets/${created.body.id}`, {
          body: { allocated: '9.00' },
        })
      ).status,
      200,
    );
  });
});

describe('Nairobi calendar and clock boundaries', () => {
  test('the default budget month and summary switch exactly at Nairobi midnight (21:00 UTC)', async () => {
    const o = await owner('2026-10-31T20:00:00Z');
    // The trial is not what is under test here: keep it open so only the calendar boundary matters.
    await ctx.db.subscription.update({
      where: { householdId: o.householdId! },
      data: { trialEndsAt: new Date('2028-01-01T00:00:00Z') },
    });
    const food = await catId(o.b, EXPENSE);
    await o.b.call('POST', '/budgets', {
      body: budget(food, { periodMonth: '2026-10-01', allocated: '10.00' }),
    });
    await o.b.call('POST', '/budgets', {
      body: budget(food, { periodMonth: '2026-11-01', allocated: '20.00' }),
    });
    const at = async (iso: string) => {
      ctx.clock.set(iso);
      const t = await o.b.call('POST', '/auth/refresh', { csrf: true });
      o.b.accessToken = t.body.accessToken;
      assert.equal(t.status, 200, `refresh at ${iso}: ${JSON.stringify(t.body)}`);
      const bud = await o.b.call('GET', '/budgets');
      assert.equal(bud.status, 200, `budgets at ${iso}: ${JSON.stringify(bud.body)}`);
      const sum = await o.b.call('GET', '/reports/summary?period=month');
      return {
        month: bud.body.items[0].periodMonth,
        from: sum.body.from,
        to: sum.body.to,
        last: sum.body.monthly[5].month,
      };
    };
    assert.deepEqual(await at('2026-10-31T20:59:59Z'), {
      month: '2026-10-01',
      from: '2026-10-01',
      to: '2026-10-31',
      last: '2026-10',
    });
    assert.deepEqual(await at('2026-10-31T21:00:00Z'), {
      month: '2026-11-01',
      from: '2026-11-01',
      to: '2026-11-30',
      last: '2026-11',
    });
    assert.deepEqual(await at('2026-11-30T20:59:59Z'), {
      month: '2026-11-01',
      from: '2026-11-01',
      to: '2026-11-30',
      last: '2026-11',
    });
  });

  test('leap day is valid; Feb 29 at 21:00 UTC is already March 1 in Nairobi; non-leap Feb 29 is invalid', async () => {
    const o = await owner('2028-02-29T10:00:00Z');
    const food = await catId(o.b, EXPENSE);
    const tx = await addTx(o.b, food, { date: '2028-02-29', amount: '9.99' });
    assert.equal(tx.status, 201);
    assert.equal((await addTx(o.b, food, { date: '2027-02-29' })).status, 400);
    const feb = await o.b.call('GET', '/reports/summary?period=month');
    assert.deepEqual(
      [feb.body.from, feb.body.to, feb.body.expenses],
      ['2028-02-01', '2028-02-29', '9.99'],
    );
    ctx.clock.set('2028-02-29T21:00:00Z');
    o.b.accessToken = (await o.b.call('POST', '/auth/refresh', { csrf: true })).body.accessToken;
    const mar = await o.b.call('GET', '/reports/summary?period=month');
    assert.deepEqual(
      [mar.body.from, mar.body.to, mar.body.expenses],
      ['2028-03-01', '2028-03-31', '0.00'],
    );
    assert.equal(mar.body.monthly[5].month, '2028-03');
    assert.equal(mar.body.monthly[4].expenses, '9.99', 'the leap-day expense sits in February');
  });
});

describe('dashboard summary', () => {
  test('fixture from the test guide: income 100.00, expenses 25.10 + 1.20, net 73.70; soft delete updates it', async () => {
    const o = await owner();
    const food = await catId(o.b, EXPENSE);
    const salary = await catId(o.b, INCOME);
    await mustAddTx(o.b, salary, { type: 'income', amount: '100.00', date: '2026-11-01' });
    await mustAddTx(o.b, food, { amount: '25.10', date: '2026-11-02' });
    const small = await mustAddTx(o.b, food, { amount: '1.20', date: '2026-11-03' });
    const month = await o.b.call('GET', '/reports/summary?period=month');
    assert.equal(month.status, 200, JSON.stringify(month.body));
    assert.deepEqual(
      [month.body.income, month.body.expenses, month.body.net],
      ['100.00', '26.30', '73.70'],
    );
    assert.ok(!('balance' in month.body) && !('cash' in month.body), 'no cash balance claim');
    const cat = month.body.byCategory.find((c: any) => c.categoryId === food);
    assert.deepEqual([cat.name, cat.type, cat.total], [EXPENSE, 'expense', '26.30']);
    await o.b.call('DELETE', `/transactions/${small.id}`);
    const after = await o.b.call('GET', '/reports/summary?period=month');
    assert.deepEqual(
      [after.body.income, after.body.expenses, after.body.net],
      ['100.00', '25.10', '74.90'],
    );
  });

  test('period=month, period=all and explicit ranges; invalid combinations are 400', async () => {
    const o = await owner();
    const food = await catId(o.b, EXPENSE);
    await mustAddTx(o.b, food, { amount: '1.00', date: '2026-09-15' });
    await mustAddTx(o.b, food, { amount: '2.00', date: '2026-10-31' });
    await mustAddTx(o.b, food, { amount: '4.00', date: '2026-11-01' });
    await mustAddTx(o.b, food, { amount: '8.00', date: '2026-11-30' });
    await mustAddTx(o.b, food, { amount: '16.00', date: '2026-12-01' });
    const s = async (qs: string) => await o.b.call('GET', `/reports/summary${qs}`);
    assert.equal((await s('')).body.expenses, '12.00', 'default is the current Nairobi month');
    assert.equal((await s('?period=month')).body.expenses, '12.00');
    const all = await s('?period=all');
    assert.equal(all.body.expenses, '31.00');
    assert.deepEqual([all.body.from, all.body.to], [null, null]);
    assert.equal(
      (await s('?from=2026-10-31&to=2026-11-01')).body.expenses,
      '6.00',
      'inclusive both ends',
    );
    assert.equal((await s('?from=2026-11-01&to=2026-11-01')).body.expenses, '4.00');
    for (const qs of [
      '?period=month&from=2026-11-01&to=2026-11-30',
      '?from=2026-11-01',
      '?to=2026-11-30',
      '?from=2026-11-30&to=2026-11-01',
      '?from=2026-02-30&to=2026-03-01',
      '?period=year',
      '?foo=bar',
    ]) {
      assert.equal((await s(qs)).status, 400, qs);
    }
  });

  test('monthly is always the last six Nairobi months, independent of the selected period', async () => {
    const o = await owner('2026-11-15T09:00:00Z');
    const food = await catId(o.b, EXPENSE);
    const salary = await catId(o.b, INCOME);
    await mustAddTx(o.b, food, { amount: '1.00', date: '2026-05-31' }); // outside the window
    await mustAddTx(o.b, food, { amount: '2.00', date: '2026-06-01' });
    await mustAddTx(o.b, salary, { type: 'income', amount: '30.00', date: '2026-08-15' });
    await mustAddTx(o.b, food, { amount: '4.00', date: '2026-11-30' });
    await mustAddTx(o.b, food, { amount: '8.00', date: '2026-12-01' }); // future month
    for (const qs of ['?period=month', '?period=all', '?from=2026-07-01&to=2026-07-31']) {
      const m = (await o.b.call('GET', `/reports/summary${qs}`)).body.monthly;
      assert.deepEqual(
        m.map((x: any) => x.month),
        ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'],
        qs,
      );
      assert.deepEqual(
        m.map((x: any) => x.expenses),
        ['2.00', '0.00', '0.00', '0.00', '0.00', '4.00'],
        qs,
      );
      assert.equal(m[2].income, '30.00');
    }
  });

  test('sums are exact decimals (no floating point drift)', async () => {
    const o = await owner();
    const food = await catId(o.b, EXPENSE);
    for (let i = 0; i < 10; i++) await mustAddTx(o.b, food, { amount: '0.10' });
    assert.equal(
      (await o.b.call('GET', '/reports/summary?period=month')).body.expenses,
      '1.00',
      '10 x 0.10 is exactly 1.00',
    );
    const p = await owner();
    const cat = await catId(p.b, EXPENSE);
    await mustAddTx(p.b, cat, { amount: '0.1' });
    await mustAddTx(p.b, cat, { amount: '0.2' });
    assert.equal((await p.b.call('GET', '/reports/summary?period=month')).body.expenses, '0.30');
    const q = await owner();
    const c3 = await catId(q.b, EXPENSE);
    await mustAddTx(q.b, c3, { amount: '999999999999.99' });
    await mustAddTx(q.b, c3, { amount: '0.01' });
    const big = await q.b.call('GET', '/reports/summary?period=month');
    assert.equal(big.body.expenses, '1000000000000.00');
    assert.equal(big.body.net, '-1000000000000.00');
  });

  test('summary is tenant-scoped and keeps archived category names in history', async () => {
    const a = await owner();
    const b = await owner();
    const aFood = await catId(a.b, EXPENSE);
    const bFood = await catId(b.b, EXPENSE);
    await mustAddTx(a.b, aFood, { amount: '5.00' });
    await mustAddTx(b.b, bFood, { amount: '700.00' });
    assert.equal((await a.b.call('GET', '/reports/summary?period=all')).body.expenses, '5.00');
    await a.b.call('PATCH', `/categories/${aFood}`, { body: { archived: true } });
    const s = await a.b.call('GET', '/reports/summary?period=all');
    assert.equal(s.body.byCategory[0].name, EXPENSE);
    assert.equal(s.body.expenses, '5.00');
  });
});

describe('concurrency', () => {
  test('parallel transaction creation and budget reads stay consistent and never error', async () => {
    const h = await household(ctx);
    const food = await catId(h.owner.b, EXPENSE);
    await h.owner.b.call('POST', '/budgets', { body: budget(food, { allocated: '1000.00' }) });
    const writers = Array.from({ length: 20 }, (_, i) =>
      addTx(i % 2 ? h.owner.b : h.contributor.b, food, { amount: '10.00', date: '2026-11-10' }),
    );
    const readers = Array.from({ length: 10 }, () =>
      h.owner.b.call('GET', '/budgets?periodMonth=2026-11-01'),
    );
    const [w, r] = await Promise.all([Promise.all(writers), Promise.all(readers)]);
    assert.ok(
      w.every((x) => x.status === 201),
      w.map((x) => x.status).join(','),
    );
    assert.ok(r.every((x) => x.status === 200));
    const final = await h.owner.b.call('GET', '/budgets?periodMonth=2026-11-01');
    assert.equal(final.body.items[0].spent, '200.00');
    assert.equal(final.body.totals.remaining, '800.00');
    assert.equal(
      (await h.owner.b.call('GET', '/reports/summary?from=2026-11-01&to=2026-11-30')).body.expenses,
      '200.00',
    );
  });

  test('archiving a category while transactions and budgets are being created never yields a server error or an inconsistent row', async () => {
    const o = await owner();
    for (let round = 0; round < 6; round++) {
      const created = await o.b.call('POST', '/categories', {
        body: { name: `Race ${round}`, type: 'expense' },
      });
      const id = created.body.id;
      const results = await Promise.all([
        o.b.call('PATCH', `/categories/${id}`, { body: { archived: true } }),
        ...Array.from({ length: 4 }, () => addTx(o.b, id)),
        o.b.call('POST', '/budgets', { body: budget(id) }),
      ]);
      assert.ok(
        results.every((x) => x.status < 500),
        results.map((x) => x.status).join(','),
      );
      assert.equal(results[0]!.status, 200);
      // After the archive has committed, nothing new can be added.
      assert.equal((await addTx(o.b, id)).status, 422);
      const bad = await ctx.db.$queryRawUnsafe<any[]>(
        `SELECT t.id FROM transactions t LEFT JOIN categories c ON (c.household_id,c.id,c.type)=(t.household_id,t.category_id,t.type) WHERE c.id IS NULL AND t.household_id='${o.householdId}'`,
      );
      assert.equal(bad.length, 0);
    }
  });

  test('concurrent edit and delete of one transaction: one wins cleanly, never a 500, deleted rows are never edited', async () => {
    const o = await owner();
    const food = await catId(o.b, EXPENSE);
    for (let i = 0; i < 6; i++) {
      const tx = await mustAddTx(o.b, food, { description: 'orig' });
      const [p, d] = await Promise.all([
        o.b.call('PATCH', `/transactions/${tx.id}`, { body: { description: 'edited' } }),
        o.b.call('DELETE', `/transactions/${tx.id}`),
      ]);
      assert.ok([200, 404].includes(p.status), `patch ${p.status}`);
      assert.ok([204, 404].includes(d.status), `delete ${d.status}`);
      const row = await ctx.db.transaction.findUniqueOrThrow({ where: { id: tx.id } });
      if (d.status === 204) assert.ok(row.deletedAt);
      if (p.status === 404)
        assert.equal(row.description, 'orig', 'a patch that lost the race changed nothing');
    }
  });
});

describe('API documentation', () => {
  test('Swagger documents every finance route with typed responses, not just request bodies', async () => {
    const res = await fetch(`${ctx.base}/api/docs-json`);
    assert.equal(res.status, 200);
    const doc: any = await res.json();
    const ok = (path: string, method: string, status: string) => {
      const op = doc.paths?.[path]?.[method];
      assert.ok(op, `${method.toUpperCase()} ${path} documented`);
      const schema = op.responses?.[status]?.content?.['application/json']?.schema;
      assert.ok(schema, `${method.toUpperCase()} ${path} ${status} has a response schema`);
      return schema;
    };
    ok('/api/v1/categories', 'get', '200');
    ok('/api/v1/categories', 'post', '201');
    ok('/api/v1/transactions', 'get', '200');
    ok('/api/v1/transactions', 'post', '201');
    ok('/api/v1/transactions/{id}', 'get', '200');
    ok('/api/v1/transactions/{id}', 'patch', '200');
    ok('/api/v1/budgets', 'get', '200');
    ok('/api/v1/budgets', 'post', '201');
    ok('/api/v1/budgets/{id}', 'patch', '200');
    ok('/api/v1/reports/summary', 'get', '200');
    for (const [p, m, s] of [
      ['/api/v1/transactions/{id}', 'delete', '204'],
      ['/api/v1/budgets/{id}', 'delete', '204'],
    ] as const) {
      assert.ok(doc.paths[p][m].responses[s], `${m} ${p} documents ${s}`);
    }
    const tx = doc.components.schemas.TransactionResponse;
    assert.ok(
      tx?.properties?.amount && tx.properties.canEdit && tx.properties.createdBy,
      'TransactionResponse describes the real shape',
    );
    assert.equal(tx.properties.amount.type, 'string', 'money is documented as a string');
    assert.ok(doc.components.schemas.BudgetResponse?.properties?.percentUsed);
    assert.ok(doc.components.schemas.SummaryResponse?.properties?.monthly);
    const post = doc.paths['/api/v1/transactions'].post;
    assert.ok(
      post.parameters?.some(
        (p: any) => p.name === 'Idempotency-Key' && p.in === 'header' && p.required,
      ),
      'Idempotency-Key header documented as required',
    );
    for (const code of ['400', '401', '402', '403']) {
      assert.ok(post.responses[code], `POST /transactions documents ${code}`);
    }
  });
});
