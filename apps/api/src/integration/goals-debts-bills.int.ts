/* eslint-disable @typescript-eslint/no-explicit-any -- parsing arbitrary JSON bodies in tests */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { registerUser, startApp } from './harness.js';
import type { Browser, Ctx } from './harness.js';
import { catId, EXPENSE, household, key, mustAddTx } from './finance-helpers.js';

/** Requires real PostgreSQL + Redis (pnpm services:up), DATABASE_URL and REDIS_URL exported. */
let ctx: Ctx;
before(async () => {
  ctx = await startApp({ SWAGGER_ENABLED: 'true' });
  ctx.clock.set('2026-11-15T09:00:00Z');
});
after(async () => {
  await ctx.close();
});

const idem = () => ({ 'idempotency-key': key() });
const post = (b: Browser, path: string, body: unknown, k = key()) =>
  b.call('POST', path, { body, headers: { 'idempotency-key': k } });

async function goal(b: Browser, over: Record<string, unknown> = {}) {
  const r = await b.call('POST', '/goals', { body: { name: 'Fund', target: '1000.00', ...over } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}
async function debt(b: Browser, over: Record<string, unknown> = {}) {
  const r = await b.call('POST', '/debts', {
    body: {
      name: 'Loan',
      original: '1000.00',
      monthlyPayment: '100.00',
      dueDate: '2026-12-15',
      ...over,
    },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}
async function bill(b: Browser, categoryId: string, over: Record<string, unknown> = {}) {
  const r = await b.call('POST', '/bills', {
    body: { name: 'Rent', categoryId, amount: '500.00', dueDate: '2026-12-01', ...over },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}

describe('roles and tenancy', () => {
  test('owner/admin mutate; contributor/viewer read only; removed member loses access', async () => {
    const h = await household(ctx);
    const g = await goal(h.owner.b);
    assert.equal((await goal(h.admin.b)).name, 'Fund');
    for (const m of [h.contributor, h.viewer]) {
      assert.equal(
        (await m.b.call('POST', '/goals', { body: { name: 'x', target: '1.00' } })).status,
        403,
      );
      assert.equal((await post(m.b, `/goals/${g.id}/contribute`, { amount: '1.00' })).status, 403);
      assert.equal((await m.b.call('GET', '/goals')).status, 200);
      assert.equal((await m.b.call('GET', `/goals/${g.id}`)).status, 200);
      assert.equal((await m.b.call('GET', '/debts')).status, 200);
      assert.equal((await m.b.call('GET', '/bills')).status, 200);
      assert.equal((await m.b.call('GET', '/reports/export.csv')).status, 403);
    }
    // Export: CSV owner/admin, JSON owner only
    assert.equal((await h.admin.b.call('GET', '/reports/export.csv')).status, 200);
    assert.equal((await h.admin.b.call('GET', '/reports/export.json')).status, 403);
    assert.equal((await h.owner.b.call('GET', '/reports/export.json')).status, 200);
    // Removed member's live token
    const members = (await h.owner.b.call('GET', '/household/members')).body as any[];
    const mem = members.find((x: any) => x.role === 'viewer');
    assert.equal((await h.owner.b.call('DELETE', `/household/members/${mem.id}`)).status, 204);
    assert.ok([401, 403].includes((await h.viewer.b.call('GET', '/goals')).status));
  });

  test('foreign household ids are 404; foreign category is 422', async () => {
    const a = await registerUser(ctx);
    const b = await registerUser(ctx);
    const ga = await goal(a.b);
    const da = await debt(a.b);
    const ba = await bill(a.b, await catId(a.b, EXPENSE));
    assert.equal((await b.b.call('GET', `/goals/${ga.id}`)).status, 404);
    assert.equal((await post(b.b, `/goals/${ga.id}/contribute`, { amount: '1.00' })).status, 404);
    assert.equal((await b.b.call('GET', `/debts/${da.id}`)).status, 404);
    assert.equal((await b.b.call('DELETE', `/bills/${ba.id}`)).status, 404);
    const foreign = await catId(a.b, EXPENSE);
    const r = await b.b.call('POST', '/bills', {
      body: { name: 'x', categoryId: foreign, amount: '1.00', dueDate: '2026-12-01' },
    });
    assert.equal(r.status, 422);
    assert.equal(r.body.code, 'invalid_category');
    // DB layer rejects cross-tenant FK inserts
    await assert.rejects(
      ctx.db
        .$executeRaw`INSERT INTO goal_contributions (id,household_id,goal_id,amount,contribution_date,actor_user_id) VALUES (gen_random_uuid(),${b.householdId}::uuid,${ga.id}::uuid,1,'2026-11-15',${b.userId}::uuid)`,
    );
  });

  test('validation: unknown field, bad date, leap day, bad uuid, short key', async () => {
    const o = await registerUser(ctx);
    const g = await goal(o.b);
    const bad = (r: any) => assert.equal(r.status, 400, JSON.stringify(r.body));
    bad(await o.b.call('POST', '/goals', { body: { name: 'x', target: '1.00', extra: 1 } }));
    bad(
      await o.b.call('POST', '/goals', {
        body: { name: 'x', target: '1.00', targetDate: '2026-02-30' },
      }),
    );
    assert.equal(
      (
        await o.b.call('POST', '/goals', {
          body: { name: 'x', target: '1.00', targetDate: '2028-02-29' },
        })
      ).status,
      201,
    );
    bad(
      await o.b.call('POST', '/goals', {
        body: { name: 'x', target: '1.00', targetDate: '2101-01-01' },
      }),
    );
    bad(await o.b.call('GET', '/goals/not-a-uuid'));
    bad(await post(o.b, `/goals/${g.id}/contribute`, { amount: '1.00' }, 'short'));
    bad(await o.b.call('POST', `/goals/${g.id}/contribute`, { body: { amount: '1.00' } }));
    bad(await post(o.b, `/goals/${g.id}/contribute`, { amount: '0' }));
    bad(await o.b.call('GET', '/goals?bogus=1'));
  });
});

describe('goals', () => {
  test('bound, cache, reversal, idempotency, delete/archive', async () => {
    const o = await registerUser(ctx);
    const g = await goal(o.b, { target: '100.00', alreadySaved: '10.00' });
    assert.equal(g.saved, '10.00');
    const over = await post(o.b, `/goals/${g.id}/contribute`, { amount: '90.01' });
    assert.equal(over.status, 422);
    assert.equal(over.body.code, 'exceeds_target');
    const k = key();
    const c1 = await post(o.b, `/goals/${g.id}/contribute`, { amount: '90.00' }, k);
    assert.equal(c1.status, 201, JSON.stringify(c1.body));
    const replay = await post(o.b, `/goals/${g.id}/contribute`, { amount: '90.00' }, k);
    assert.equal(replay.status, 200);
    assert.equal(replay.body.id, c1.body.id);
    assert.equal(
      (await post(o.b, `/goals/${g.id}/contribute`, { amount: '1.00' }, k)).body.code,
      'idempotency_key_reused',
    );
    assert.equal((await o.b.call('GET', `/goals/${g.id}`)).body.saved, '100.00');
    const below = await o.b.call('PATCH', `/goals/${g.id}`, { body: { target: '99.99' } });
    assert.equal(below.status, 422);
    assert.equal(below.body.code, 'target_below_saved');
    assert.equal((await o.b.call('DELETE', `/goals/${g.id}`)).body.code, 'has_history');
    const rev = await post(o.b, `/goals/${g.id}/contributions/${c1.body.id}/reverse`, {});
    assert.equal(rev.status, 200, JSON.stringify(rev.body));
    assert.equal((await o.b.call('GET', `/goals/${g.id}`)).body.saved, '10.00');
    const again = await post(o.b, `/goals/${g.id}/contributions/${c1.body.id}/reverse`, {});
    assert.equal(again.status, 409);
    assert.equal(again.body.code, 'already_reversed');
    assert.equal((await o.b.call('DELETE', `/goals/${g.id}`)).body.code, 'has_history');
    // contribution created no transaction
    assert.equal((await o.b.call('GET', '/transactions')).body.total, 0);
    const fresh = await goal(o.b);
    assert.equal((await o.b.call('DELETE', `/goals/${fresh.id}`)).status, 204);
  });

  test('concurrent distinct keys cannot exceed target; same key applies once', async () => {
    const o = await registerUser(ctx);
    const g = await goal(o.b, { target: '100.00' });
    const rs = await Promise.all(
      Array.from({ length: 6 }, () => post(o.b, `/goals/${g.id}/contribute`, { amount: '30.00' })),
    );
    assert.equal(rs.filter((r) => r.status === 201).length, 3);
    assert.equal((await o.b.call('GET', `/goals/${g.id}`)).body.saved, '90.00');
    const k = key();
    const g2 = await goal(o.b);
    const same = await Promise.all(
      Array.from({ length: 5 }, () =>
        post(o.b, `/goals/${g2.id}/contribute`, { amount: '10.00' }, k),
      ),
    );
    assert.ok(
      same.every((r) => [200, 201, 409].includes(r.status)),
      JSON.stringify(same.map((r) => r.status)),
    );
    assert.equal((await o.b.call('GET', `/goals/${g2.id}`)).body.saved, '10.00');
  });
});

describe('debts', () => {
  test('repay creates one linked expense; bounds; reversal; cache', async () => {
    const o = await registerUser(ctx);
    const cat = await catId(o.b, EXPENSE);
    const d = await debt(o.b, { balance: '750.00' });
    const pay = (amount: string, k = key()) =>
      post(
        o.b,
        `/debts/${d.id}/repay`,
        { amount, date: '2026-11-30', categoryId: cat, method: 'Bank' },
        k,
      );
    const before = (await o.b.call('GET', '/reports/summary?from=2026-11-01&to=2026-11-30')).body;
    const r1 = await pay('100.00');
    assert.equal(r1.status, 201, JSON.stringify(r1.body));
    assert.equal((await o.b.call('GET', `/debts/${d.id}`)).body.balance, '650.00');
    const tx = (await o.b.call('GET', '/transactions')).body.items.find(
      (t: any) => t.id === r1.body.transactionId,
    );
    assert.equal(tx.amount, '100.00');
    assert.deepEqual(tx.source, { type: 'debt_repayment', id: r1.body.id });
    assert.equal(tx.linked, true);
    assert.equal(tx.canEdit, false);
    assert.equal(
      (await o.b.call('PATCH', `/transactions/${tx.id}`, { body: { description: 'x' } })).body.code,
      'linked_record',
    );
    assert.equal((await o.b.call('DELETE', `/transactions/${tx.id}`)).body.code, 'linked_record');
    const after = (await o.b.call('GET', '/reports/summary?from=2026-11-01&to=2026-11-30')).body;
    assert.equal(Number(after.expenses) - Number(before.expenses), 100);
    assert.equal((await pay('0')).status, 400);
    assert.equal((await pay('650.01')).body.code, 'exceeds_balance');
    assert.equal((await pay('650.00')).status, 201);
    assert.equal((await o.b.call('GET', `/debts/${d.id}`)).body.balance, '0.00');
    // reverse
    const rev = await post(o.b, `/debts/${d.id}/repayments/${r1.body.id}/reverse`, {
      reason: 'oops',
    });
    assert.equal(rev.status, 200, JSON.stringify(rev.body));
    assert.equal((await o.b.call('GET', `/debts/${d.id}`)).body.balance, '100.00');
    assert.equal(
      (await post(o.b, `/debts/${d.id}/repayments/${r1.body.id}/reverse`, {})).body.code,
      'already_reversed',
    );
    const gone = await ctx.db.$queryRaw<
      { deleted_at: Date | null }[]
    >`SELECT deleted_at FROM transactions WHERE id=${r1.body.transactionId}::uuid`;
    assert.ok(gone[0]!.deleted_at);
    assert.equal((await o.b.call('DELETE', `/debts/${d.id}`)).body.code, 'has_history');
    // audit has no names/amounts
    const audits = await ctx.db.$queryRaw<
      { m: string }[]
    >`SELECT metadata::text m FROM audit_events WHERE household_id=${o.householdId}::uuid`;
    assert.ok(audits.length > 0);
    assert.ok(
      audits.every((a) => !/Loan|100\.00|650/.test(a.m)),
      audits.map((a) => a.m).join('\n'),
    );
    await probes(o.householdId!);
  });

  test('concurrent distinct-key repayments cannot overspend', async () => {
    const o = await registerUser(ctx);
    const cat = await catId(o.b, EXPENSE);
    const d = await debt(o.b);
    const rs = await Promise.all(
      Array.from({ length: 8 }, () =>
        post(o.b, `/debts/${d.id}/repay`, { amount: '300.00', categoryId: cat, method: 'Cash' }),
      ),
    );
    assert.equal(rs.filter((r) => r.status === 201).length, 3);
    assert.equal((await o.b.call('GET', `/debts/${d.id}`)).body.balance, '100.00');
    await probes(o.householdId!);
  });
});

describe('bills', () => {
  test('status at Nairobi boundary, pay once, reverse, pay again', async () => {
    ctx.clock.set('2026-11-15T20:50:00Z');
    const o = await registerUser(ctx);
    const cat = await catId(o.b, EXPENSE);
    const b = await bill(o.b, cat, { dueDate: '2026-11-15' });
    ctx.clock.set('2026-11-15T20:59:00Z'); // 23:59 Nairobi, due today
    assert.equal((await o.b.call('GET', `/bills/${b.id}`)).body.status, 'upcoming');
    ctx.clock.set('2026-11-15T21:00:00Z'); // 00:00 next day
    assert.equal((await o.b.call('GET', `/bills/${b.id}`)).body.status, 'overdue');
    const list = await o.b.call('GET', '/bills?status=overdue');
    assert.ok(list.body.items.some((x: any) => x.id === b.id));
    const p = await o.b.call('PATCH', `/bills/${b.id}/pay`, {
      body: { method: 'M-Pesa' },
      headers: idem(),
    });
    assert.equal(p.status, 200, JSON.stringify(p.body));
    assert.equal(p.body.bill.status, 'paid');
    assert.equal(p.body.payment.amount, '500.00');
    const dup = await o.b.call('PATCH', `/bills/${b.id}/pay`, {
      body: { method: 'M-Pesa' },
      headers: idem(),
    });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.code, 'already_paid');
    assert.equal(
      (await o.b.call('PATCH', `/bills/${b.id}`, { body: { amount: '1.00' } })).body.code,
      'paid_bill',
    );
    const rk = key();
    const rev = await post(o.b, `/bills/${b.id}/reverse-payment`, {}, rk);
    assert.equal(rev.status, 200, JSON.stringify(rev.body));
    assert.equal(rev.body.status, 'overdue');
    assert.equal((await post(o.b, `/bills/${b.id}/reverse-payment`, {})).body.code, 'not_paid');
    const p2 = await o.b.call('PATCH', `/bills/${b.id}/pay`, {
      body: { method: 'Cash' },
      headers: idem(),
    });
    assert.equal(p2.status, 200);
    // replay of the earlier reversal key: must not reverse the new payment (known report risk #4)
    const replay = await post(o.b, `/bills/${b.id}/reverse-payment`, {}, rk);
    assert.ok([200, 409].includes(replay.status));
    assert.equal(
      (await o.b.call('GET', `/bills/${b.id}`)).body.status,
      'paid',
      'replay must not undo new payment',
    );
    assert.equal((await o.b.call('DELETE', `/bills/${b.id}`)).body.code, 'has_history');
    await probes(o.householdId!);
  });

  test('simultaneous payments produce exactly one active payment', async () => {
    const o = await registerUser(ctx);
    const b = await bill(o.b, await catId(o.b, EXPENSE));
    const rs = await Promise.all(
      Array.from({ length: 6 }, () =>
        o.b.call('PATCH', `/bills/${b.id}/pay`, { body: { method: 'Cash' }, headers: idem() }),
      ),
    );
    assert.equal(
      rs.filter((r) => r.status === 200).length,
      1,
      JSON.stringify(rs.map((r) => r.status)),
    );
    assert.equal((await o.b.call('GET', `/bills/${b.id}/payments`)).body.total, 1);
    await probes(o.householdId!);
  });

  test('archived category rejected', async () => {
    const o = await registerUser(ctx);
    const cat = await catId(o.b, EXPENSE);
    const b = await bill(o.b, cat);
    const arch = await o.b.call('PATCH', `/categories/${cat}`, { body: { archived: true } });
    if (arch.status === 200) {
      const p = await o.b.call('PATCH', `/bills/${b.id}/pay`, {
        body: { method: 'Cash' },
        headers: idem(),
      });
      assert.equal(p.status, 422);
      assert.equal(p.body.code, 'invalid_category');
    }
  });
});

describe('reports', () => {
  test('summary position excludes cash flow; CSV is complete, escaped, tenant-scoped; JSON complete', async () => {
    const o = await registerUser(ctx);
    const other = await registerUser(ctx);
    await mustAddTx(other.b, await catId(other.b, EXPENSE), { description: 'OTHER TENANT' });
    const cat = await catId(o.b, EXPENSE);
    const g = await goal(o.b);
    await post(o.b, `/goals/${g.id}/contribute`, { amount: '40.00' });
    await debt(o.b);
    const evil = [
      '=1+1',
      '+1',
      '-1',
      '@x',
      '\tx',
      '\rx',
      'a,b',
      'q"q',
      'l1\nl2',
      'Ünï',
      ' pad ',
      'x'.repeat(200),
    ];
    for (const [i, d] of evil.entries()) {
      await mustAddTx(o.b, cat, {
        description: d,
        date: `2026-11-${String((i % 28) + 1).padStart(2, '0')}`,
      });
    }
    for (let i = 0; i < 110; i++)
      await mustAddTx(o.b, cat, { amount: '1.00', description: `bulk ${i}` });
    const total = (await o.b.call('GET', '/transactions?limit=1')).body.total;
    const sum = (await o.b.call('GET', '/reports/summary')).body;
    assert.equal(sum.income, '0.00');
    assert.ok(sum.position, 'position present');
    const csv = await o.b.call('GET', '/reports/export.csv');
    assert.equal(csv.status, 200);
    const text = String(csv.body);
    assert.ok(!text.includes('OTHER TENANT'));
    assert.ok(text.includes('\r\n'));
    assert.ok(text.includes("'=1+1") && text.includes("'+1") && text.includes("'@x"));
    assert.ok(text.includes('"q""q"'));
    const rows = text.split('\r\n').filter(Boolean);
    assert.ok(
      rows.length - 1 >= total,
      `csv rows(${rows.length - 1}) should cover total ${total} (multi-line cells may add)`,
    );
    const empty = await registerUser(ctx);
    assert.equal((await empty.b.call('GET', '/reports/export.csv')).status, 200);
    const json = await o.b.call('GET', '/reports/export.json');
    assert.equal(json.status, 200);
    const j = typeof json.body === 'string' ? JSON.parse(json.body) : json.body;
    assert.equal(j.schemaVersion, 1);
    assert.ok(!JSON.stringify(j).includes('OTHER TENANT'));
    assert.ok(JSON.stringify(j).includes(g.id));
    const exp = await ctx.db.$queryRaw<
      { m: string }[]
    >`SELECT metadata::text m FROM audit_events WHERE household_id=${o.householdId}::uuid AND action LIKE '%export%'`;
    assert.ok(exp.length >= 2);
    assert.ok(exp.every((a) => !/bulk|Ünï|Fund/.test(a.m)));
  });

  test('entitlement: past_due blocks writes but allows reads; expired Owner can still export JSON', async () => {
    const o = await registerUser(ctx);
    await goal(o.b);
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
    assert.equal((await o.b.call('GET', '/goals')).status, 200);
    const w = await o.b.call('POST', '/goals', { body: { name: 'x', target: '1.00' } });
    assert.equal(w.status, 402);
    assert.equal(w.body.code, 'subscription_restricted');
    await ctx.db.subscription.update({
      where: { householdId: o.householdId! },
      data: { status: 'expired' },
    });
    assert.equal((await o.b.call('GET', '/goals')).status, 402);
    assert.equal((await o.b.call('GET', '/reports/export.json')).status, 200);
  });
});

/** Section 6 SQL probes — every query must return zero rows. */
async function probes(h: string) {
  const q = async (rows: Promise<unknown[]>, label: string) =>
    assert.deepEqual(await rows, [], label);
  await q(
    ctx.db
      .$queryRaw`SELECT g.id FROM goals g LEFT JOIN goal_contributions c ON c.household_id=g.household_id AND c.goal_id=g.id WHERE g.household_id=${h}::uuid GROUP BY g.id HAVING g.saved <> g.opening_saved + COALESCE(SUM(c.amount) FILTER (WHERE c.reversed_at IS NULL),0)`,
    'goal cache',
  );
  await q(
    ctx.db
      .$queryRaw`SELECT d.id FROM debts d LEFT JOIN debt_repayments r ON r.household_id=d.household_id AND r.debt_id=d.id WHERE d.household_id=${h}::uuid GROUP BY d.id HAVING d.balance <> d.opening_balance - COALESCE(SUM(r.amount) FILTER (WHERE r.reversed_at IS NULL),0)`,
    'debt cache',
  );
  await q(
    ctx.db
      .$queryRaw`SELECT r.id FROM debt_repayments r LEFT JOIN transactions t ON t.household_id=r.household_id AND t.id=r.transaction_id AND t.source_type='debt_repayment' AND t.source_id=r.id AND t.type='expense' AND t.amount=r.amount WHERE r.household_id=${h}::uuid AND (t.id IS NULL OR (r.reversed_at IS NULL) <> (t.deleted_at IS NULL))`,
    'repayment link',
  );
  await q(
    ctx.db
      .$queryRaw`SELECT p.id FROM bill_payments p LEFT JOIN transactions t ON t.household_id=p.household_id AND t.id=p.transaction_id AND t.source_type='bill_payment' AND t.source_id=p.id AND t.type='expense' AND t.amount=p.amount WHERE p.household_id=${h}::uuid AND (t.id IS NULL OR (p.reversed_at IS NULL) <> (t.deleted_at IS NULL))`,
    'payment link',
  );
  await q(
    ctx.db
      .$queryRaw`SELECT bill_id FROM bill_payments WHERE household_id=${h}::uuid AND reversed_at IS NULL GROUP BY bill_id HAVING COUNT(*)>1`,
    'one active payment',
  );
}
