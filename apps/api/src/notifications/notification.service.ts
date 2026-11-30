import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Db } from '../common/audit.service.js';
import { calendarDate, monthOf, nextMonth } from '../finance/values.js';

@Injectable()
export class NotificationService {
  /** Called in the financial write transaction; the outbox event commits with the crossing. */
  async budgetCrossing(
    db: Db,
    householdId: string,
    categoryId: string,
    date: Date,
    now: Date,
  ): Promise<void> {
    const month = monthOf(date.toISOString().slice(0, 10));
    const budget = await db.budget.findUnique({
      where: {
        householdId_categoryId_periodMonth: {
          householdId,
          categoryId,
          periodMonth: calendarDate(month),
        },
      },
    });
    if (!budget || budget.allocated.lte(0)) return;
    const spent = await db.transaction.aggregate({
      where: {
        householdId,
        categoryId,
        type: 'expense',
        deletedAt: null,
        date: { gte: calendarDate(month), lt: new Date(`${nextMonth(month)}T00:00:00.000Z`) },
      },
      _sum: { amount: true },
    });
    if (!spent._sum.amount) return;
    const members = await db.householdMember.findMany({
      where: {
        householdId,
        status: 'active',
        role: { in: ['owner', 'administrator'] },
        user: { status: 'active', emailVerifiedAt: { not: null } },
      },
      select: { userId: true, user: { select: { notificationPreferences: true } } },
    });
    const recipients = members
      .filter((m) => m.user.notificationPreferences?.budgetAlerts !== false)
      .map((m) => m.userId);
    if (!recipients.length) return;
    for (const threshold of [80, 100]) {
      if (!spent._sum.amount.mul(100).gte(budget.allocated.mul(threshold))) continue;
      const state = await db.budgetAlertState.createMany({
        data: [
          {
            householdId,
            budgetId: budget.id,
            periodMonth: budget.periodMonth,
            threshold,
            notifiedAt: now,
          },
        ],
        skipDuplicates: true,
      });
      if (!state.count) continue;
      for (const userId of recipients) {
        const id = randomUUID();
        const event = await db.outboxEvent.createMany({
          data: [
            {
              id,
              type: 'email.budget_threshold_alert',
              recipientUserId: userId,
              householdId,
              payload: { budgetId: budget.id, threshold, month },
              dedupeKey: `budget_threshold:${budget.id}:${month}:${threshold}:${userId}`,
              availableAt: now,
            },
          ],
          skipDuplicates: true,
        });
        if (event.count)
          await db.notificationLog.create({
            data: {
              outboxEventId: id,
              template: 'budget_threshold_alert',
              recipientMasked: '[queued]',
              status: 'queued',
            },
          });
      }
    }
  }
}
