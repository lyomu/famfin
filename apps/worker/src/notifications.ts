import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@famfin/db';

export type WorkerClock = { now(): Date };
export const systemWorkerClock: WorkerClock = { now: () => new Date() };
const LIMIT = 100;
export function nairobiDate(now: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function dateOnly(d: Date): string {
  return d.toISOString().slice(0, 10);
}

async function eligible(
  prisma: PrismaClient,
  householdId: string,
  preference: 'billReminders' | 'budgetAlerts' | null,
) {
  const members = await prisma.householdMember.findMany({
    where: {
      householdId,
      status: 'active',
      role: { in: ['owner', 'administrator'] },
      user: { status: 'active', emailVerifiedAt: { not: null } },
    },
    select: { userId: true, user: { select: { notificationPreferences: true } } },
    orderBy: { id: 'asc' },
  });
  return members
    .filter((m) => !preference || m.user.notificationPreferences?.[preference] !== false)
    .map((m) => m.userId);
}

async function enqueue(
  prisma: PrismaClient,
  type: string,
  householdId: string,
  userId: string,
  payload: Record<string, string>,
  key: string,
  now: Date,
) {
  return prisma.$transaction(async (tx) => {
    const id = randomUUID();
    const inserted = await tx.outboxEvent.createMany({
      data: [
        {
          id,
          type: `email.${type}`,
          recipientUserId: userId,
          householdId,
          payload,
          dedupeKey: key,
          availableAt: now,
        },
      ],
      skipDuplicates: true,
    });
    if (inserted.count)
      await tx.notificationLog.create({
        data: { outboxEventId: id, template: type, recipientMasked: '[queued]', status: 'queued' },
      });
    return inserted.count;
  });
}

export async function sweepTrials(prisma: PrismaClient, clock: WorkerClock): Promise<number> {
  const now = clock.now();
  const today = nairobiDate(now);
  let cursor: string | undefined;
  let count = 0;
  for (;;) {
    const rows = await prisma.subscription.findMany({
      where: { status: 'trialing' },
      orderBy: { id: 'asc' },
      take: LIMIT,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    for (const row of rows) {
      const due = nairobiDate(row.trialEndsAt);
      const kind =
        due === addDays(today, 3)
          ? 'trial_ending_soon'
          : row.trialEndsAt <= now && due >= addDays(today, -3)
            ? 'trial_ended' // only shortly after the end: never mail long-expired trials on first scan
            : null;
      if (!kind) continue;
      const household = await prisma.household.findUnique({
        where: { id: row.householdId },
        select: { ownerUserId: true },
      });
      if (!household) continue;
      const recipients = await eligible(prisma, row.householdId, null);
      if (!recipients.includes(household.ownerUserId)) continue;
      count += await enqueue(
        prisma,
        kind,
        row.householdId,
        household.ownerUserId,
        { subscriptionId: row.id },
        `${kind}:${row.id}:${household.ownerUserId}`,
        now,
      );
    }
    if (rows.length < LIMIT) break;
    cursor = rows.at(-1)!.id;
  }
  return count;
}

export async function sweepBills(prisma: PrismaClient, clock: WorkerClock): Promise<number> {
  const now = clock.now();
  const today = nairobiDate(now);
  const dates = [today, addDays(today, 3)];
  let cursor: string | undefined;
  let count = 0;
  for (;;) {
    const rows = await prisma.bill.findMany({
      where: {
        archivedAt: null,
        dueDate: { in: dates.map((d) => new Date(`${d}T00:00:00.000Z`)) },
        payments: { none: { reversedAt: null } },
      },
      orderBy: { id: 'asc' },
      take: LIMIT,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    for (const bill of rows) {
      const due = dateOnly(bill.dueDate);
      const window = due === today ? 'due' : 'three_days';
      for (const userId of await eligible(prisma, bill.householdId, 'billReminders')) {
        count += await enqueue(
          prisma,
          'bill_due_reminder',
          bill.householdId,
          userId,
          { billId: bill.id, dueDate: due, window },
          `bill_due:${bill.id}:${due}:${window}:${userId}`,
          now,
        );
      }
    }
    if (rows.length < LIMIT) break;
    cursor = rows.at(-1)!.id;
  }
  return count;
}

export async function sweepBudgets(
  prisma: PrismaClient,
  clock: WorkerClock,
  householdId?: string,
): Promise<number> {
  const now = clock.now();
  let cursor: string | undefined;
  let count = 0;
  for (;;) {
    const rows = await prisma.budget.findMany({
      where: householdId ? { householdId } : {},
      orderBy: { id: 'asc' },
      take: LIMIT,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    for (const budget of rows) {
      if (budget.allocated.lte(0)) continue;
      const month = dateOnly(budget.periodMonth);
      const next = new Date(`${month}T00:00:00.000Z`);
      next.setUTCMonth(next.getUTCMonth() + 1);
      const spent = await prisma.transaction.aggregate({
        where: {
          householdId: budget.householdId,
          categoryId: budget.categoryId,
          type: 'expense',
          deletedAt: null,
          date: { gte: budget.periodMonth, lt: next },
        },
        _sum: { amount: true },
      });
      const recipients = await eligible(prisma, budget.householdId, 'budgetAlerts');
      if (!recipients.length) continue;
      for (const threshold of [80, 100]) {
        if (!spent._sum.amount?.mul(100).gte(budget.allocated.mul(threshold))) continue;
        await prisma.$transaction(async (tx) => {
          const created = await tx.budgetAlertState.createMany({
            data: [
              {
                householdId: budget.householdId,
                budgetId: budget.id,
                periodMonth: budget.periodMonth,
                threshold,
                notifiedAt: now,
              },
            ],
            skipDuplicates: true,
          });
          if (!created.count) return;
          for (const userId of recipients) {
            const id = randomUUID();
            const event = await tx.outboxEvent.createMany({
              data: [
                {
                  id,
                  type: 'email.budget_threshold_alert',
                  recipientUserId: userId,
                  householdId: budget.householdId,
                  payload: { budgetId: budget.id, threshold, month },
                  dedupeKey: `budget_threshold:${budget.id}:${month}:${threshold}:${userId}`,
                  availableAt: now,
                },
              ],
              skipDuplicates: true,
            });
            if (event.count) {
              await tx.notificationLog.create({
                data: {
                  outboxEventId: id,
                  template: 'budget_threshold_alert',
                  recipientMasked: '[queued]',
                  status: 'queued',
                },
              });
              count++;
            }
          }
        });
      }
    }
    if (rows.length < LIMIT) break;
    cursor = rows.at(-1)!.id;
  }
  return count;
}
