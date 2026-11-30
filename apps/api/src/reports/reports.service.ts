import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@famfin/db';
import { CLOCK } from '../config/env.token.js';
import { AuditService } from '../common/audit.service.js';
import type { Clock } from '../common/clock.js';
import { PrismaService } from '../common/prisma.service.js';
import { FinanceService } from '../finance/finance.service.js';
import type { FinanceCtx } from '../finance/finance.service.js';
import { calendarDate, dateString, moneyString, nairobiToday } from '../finance/values.js';
import type { SummaryQuery } from '../finance/dto.js';
import type { CsvQuery } from './dto.js';
import { csvLine } from './csv.js';

@Injectable()
export class ReportsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(FinanceService) private readonly finance: FinanceService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}
  async position(ctx: FinanceCtx) {
    const today = calendarDate(nairobiToday(this.clock.now()));
    const [goals, debts, bills, overdue] = await this.prisma.db.$transaction([
      this.prisma.db.goal.aggregate({
        where: { householdId: ctx.householdId, archivedAt: null },
        _sum: { saved: true, target: true },
      }),
      this.prisma.db.debt.aggregate({
        where: { householdId: ctx.householdId, archivedAt: null },
        _sum: { balance: true },
      }),
      this.prisma.db.bill.aggregate({
        where: {
          householdId: ctx.householdId,
          archivedAt: null,
          payments: { none: { reversedAt: null } },
        },
        _sum: { amount: true },
      }),
      this.prisma.db.bill.count({
        where: {
          householdId: ctx.householdId,
          archivedAt: null,
          dueDate: { lt: today },
          payments: { none: { reversedAt: null } },
        },
      }),
    ]);
    const zero = new Prisma.Decimal(0);
    return {
      goalsSaved: moneyString(goals._sum.saved ?? zero),
      goalsTarget: moneyString(goals._sum.target ?? zero),
      debtOutstanding: moneyString(debts._sum.balance ?? zero),
      billsUnpaidTotal: moneyString(bills._sum.amount ?? zero),
      billsOverdueCount: overdue,
    };
  }
  async summary(ctx: FinanceCtx, q: SummaryQuery) {
    return { ...(await this.finance.summary(ctx, q)), position: await this.position(ctx) };
  }
  csvHeader() {
    return csvLine(
      ['Date', 'Description', 'Type', 'Category', 'Method', 'Amount', 'Source', 'Created by'].map(
        (value) => ({ value }),
      ),
    );
  }
  async *csvRows(ctx: FinanceCtx, q: CsvQuery) {
    const where = this.finance.transactionWhere(ctx, q);
    let cursor: string | undefined;
    while (true) {
      const rows = await this.prisma.db.transaction.findMany({
        where,
        include: {
          category: { select: { name: true } },
          createdBy: { select: { fullName: true } },
        },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        take: 1000,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      if (!rows.length) break;
      for (const row of rows)
        yield csvLine([
          { value: dateString(row.date) },
          { value: row.description },
          { value: row.type },
          { value: row.category.name },
          { value: row.method },
          { value: moneyString(row.amount), text: false },
          { value: row.sourceType ?? '' },
          { value: row.createdBy.fullName },
        ]);
      cursor = rows[rows.length - 1]!.id;
      if (rows.length < 1000) break;
    }
  }
  async auditExport(ctx: FinanceCtx, format: 'csv' | 'json', count: number, filters = false) {
    await this.audit.record({
      action: 'report.export',
      outcome: 'success',
      actorUserId: ctx.userId,
      householdId: ctx.householdId,
      targetType: 'household',
      targetId: ctx.householdId,
      requestId: ctx.requestId,
      metadata: { format, count, filters },
    });
  }
  async household(ctx: FinanceCtx) {
    return this.prisma.db.household.findUniqueOrThrow({
      where: { id: ctx.householdId },
      select: { id: true, name: true, currency: true },
    });
  }
  /** A bounded section iterator keeps large exports from loading the whole household into memory. */
  async *jsonSections(ctx: FinanceCtx): AsyncGenerator<{ name: string; items: unknown[] }> {
    const h = ctx.householdId;
    const sections = [
      {
        name: 'members',
        fetch: (skip: number) =>
          this.prisma.db.householdMember.findMany({
            where: { householdId: h },
            include: { user: { select: { id: true, email: true, fullName: true } } },
            orderBy: { id: 'asc' },
            skip,
            take: 500,
          }),
      },
      {
        name: 'categories',
        fetch: (skip: number) =>
          this.prisma.db.category.findMany({
            where: { householdId: h },
            orderBy: { id: 'asc' },
            skip,
            take: 500,
          }),
      },
      {
        name: 'transactions',
        fetch: (skip: number) =>
          this.prisma.db.transaction.findMany({
            where: { householdId: h },
            orderBy: { id: 'asc' },
            skip,
            take: 500,
          }),
      },
      {
        name: 'budgets',
        fetch: (skip: number) =>
          this.prisma.db.budget.findMany({
            where: { householdId: h },
            orderBy: { id: 'asc' },
            skip,
            take: 500,
          }),
      },
      {
        name: 'goals',
        fetch: (skip: number) =>
          this.prisma.db.goal.findMany({
            where: { householdId: h },
            include: { contributions: true },
            orderBy: { id: 'asc' },
            skip,
            take: 500,
          }),
      },
      {
        name: 'debts',
        fetch: (skip: number) =>
          this.prisma.db.debt.findMany({
            where: { householdId: h },
            include: { repayments: true },
            orderBy: { id: 'asc' },
            skip,
            take: 500,
          }),
      },
      {
        name: 'bills',
        fetch: (skip: number) =>
          this.prisma.db.bill.findMany({
            where: { householdId: h },
            include: { payments: true },
            orderBy: { id: 'asc' },
            skip,
            take: 500,
          }),
      },
    ];
    for (const section of sections) {
      let skip = 0;
      while (true) {
        const items = await section.fetch(skip);
        yield { name: section.name, items };
        skip += items.length;
        if (items.length < 500) break;
      }
    }
  }
  generatedAt() {
    return this.clock.now().toISOString();
  }
  today() {
    return nairobiToday(this.clock.now());
  }
}
