import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@famfin/db';
import type { Category, CategoryType, Transaction } from '@famfin/db';
import { CLOCK } from '../config/env.token.js';
import { AuditService } from '../common/audit.service.js';
import type { Db } from '../common/audit.service.js';
import type { Clock } from '../common/clock.js';
import { ApiError } from '../common/errors.js';
import { PrismaService } from '../common/prisma.service.js';
import { IdempotencyService } from '../common/idempotency.service.js';
import { NotificationService } from '../notifications/notification.service.js';
import type {
  CreateBudgetDto,
  CreateCategoryDto,
  CreateTransactionDto,
  PatchBudgetDto,
  PatchCategoryDto,
  PatchTransactionDto,
  SummaryQuery,
  TransactionQuery,
} from './dto.js';
import {
  calendarDate,
  dateString,
  money,
  moneyString,
  monthOf,
  nairobiToday,
  nextMonth,
} from './values.js';

export type FinanceCtx = {
  userId: string;
  householdId: string;
  role: 'owner' | 'administrator' | 'contributor' | 'viewer';
  requestId?: string;
};
const missing = () => new ApiError(404, 'not_found', 'Record not found.');
const conflict = () => new ApiError(409, 'conflict', 'A record with these details already exists.');
const unique = (error: unknown) => (error as { code?: string }).code === 'P2002';
const zero = () => new Prisma.Decimal(0);

@Injectable()
export class FinanceService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(NotificationService) private readonly notifications: NotificationService,
  ) {}
  private canManage(ctx: FinanceCtx) {
    return ctx.role === 'owner' || ctx.role === 'administrator';
  }
  /**
   * Verifies the category is an active one of the right type in this household and takes a shared
   * row lock until the surrounding transaction ends, so a concurrent archive cannot slip in between
   * the check and the insert/update that depends on it.
   */
  async lockedCategory(db: Db, ctx: FinanceCtx, id: string, type: CategoryType) {
    const rows = await db.$queryRaw<{ id: string }[]>`
      SELECT id FROM categories
      WHERE id = ${id}::uuid AND household_id = ${ctx.householdId}::uuid
        AND type = ${type}::"CategoryType" AND archived_at IS NULL
      FOR SHARE`;
    if (rows.length === 0)
      throw new ApiError(422, 'invalid_category', 'Choose an active category of the right type.');
  }
  /**
   * Normalised key computed by PostgreSQL itself so it always satisfies the table CHECK
   * (JavaScript and PostgreSQL lower-casing differ for some Unicode characters).
   */
  private async keyOf(name: string): Promise<string> {
    const pattern = '\\s+';
    const rows = await this.prisma.db.$queryRaw<{ k: string }[]>`
      SELECT lower(regexp_replace(trim(${name}::text), ${pattern}::text, ' ', 'g')) AS k`;
    return rows[0]!.k;
  }
  private publicCategory(c: Category) {
    return {
      id: c.id,
      name: c.name,
      type: c.type,
      archivedAt: c.archivedAt ? c.archivedAt.toISOString() : null,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    };
  }
  async categories(ctx: FinanceCtx, type?: CategoryType, includeArchived = false) {
    const items = await this.prisma.db.category.findMany({
      where: {
        householdId: ctx.householdId,
        ...(type ? { type } : {}),
        ...(includeArchived ? {} : { archivedAt: null }),
      },
      orderBy: [{ type: 'asc' }, { name: 'asc' }],
    });
    return {
      items: items.map((c) => this.publicCategory(c)),
      page: 1,
      limit: items.length,
      total: items.length,
    };
  }
  async createCategory(ctx: FinanceCtx, dto: CreateCategoryDto) {
    const name = dto.name.trim().replace(/\s+/g, ' ');
    if (!name || name.length > 60)
      throw new ApiError(400, 'validation_failed', 'Invalid category name.');
    try {
      return await this.prisma.db.$transaction(async (tx) => {
        const row = await tx.category.create({
          data: {
            householdId: ctx.householdId,
            type: dto.type,
            name,
            nameKey: await this.keyOf(name),
          },
        });
        await this.audit.record(
          {
            action: 'category.create',
            outcome: 'success',
            actorUserId: ctx.userId,
            householdId: ctx.householdId,
            targetType: 'category',
            targetId: row.id,
            requestId: ctx.requestId,
            metadata: { type: row.type },
          },
          tx,
        );
        return this.publicCategory(row);
      });
    } catch (error) {
      if (unique(error)) throw conflict();
      throw error;
    }
  }
  async patchCategory(ctx: FinanceCtx, id: string, dto: PatchCategoryDto) {
    const old = await this.prisma.db.category.findFirst({
      where: { id, householdId: ctx.householdId },
    });
    if (!old) throw missing();
    const name = dto.name?.trim().replace(/\s+/g, ' ');
    if (dto.name !== undefined && (!name || name.length > 60))
      throw new ApiError(400, 'validation_failed', 'Invalid category name.');
    try {
      return await this.prisma.db.$transaction(async (tx) => {
        const row = await tx.category.update({
          where: { id },
          data: {
            ...(name ? { name, nameKey: await this.keyOf(name) } : {}),
            ...(dto.archived === undefined
              ? {}
              : { archivedAt: dto.archived ? this.clock.now() : null }),
          },
        });
        await this.audit.record(
          {
            action: dto.archived ? 'category.archive' : 'category.update',
            outcome: 'success',
            actorUserId: ctx.userId,
            householdId: ctx.householdId,
            targetType: 'category',
            targetId: id,
            requestId: ctx.requestId,
            metadata: { type: row.type },
          },
          tx,
        );
        return this.publicCategory(row);
      });
    } catch (error) {
      if (unique(error)) throw conflict();
      throw error;
    }
  }
  private serializeTransaction(
    ctx: FinanceCtx,
    row: Transaction & { category: { name: string }; createdBy: { id: string; fullName: string } },
  ) {
    return {
      id: row.id,
      date: dateString(row.date),
      description: row.description,
      type: row.type,
      method: row.method,
      amount: moneyString(row.amount),
      categoryId: row.categoryId,
      categoryName: row.category.name,
      createdBy: { userId: row.createdBy.id, name: row.createdBy.fullName },
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      linked: !!row.sourceId,
      source: row.sourceId
        ? { type: row.sourceType as 'bill_payment' | 'debt_repayment', id: row.sourceId }
        : null,
      canEdit:
        !row.sourceId &&
        (this.canManage(ctx) || (ctx.role === 'contributor' && row.createdByUserId === ctx.userId)),
    };
  }
  private transactionInclude = {
    category: { select: { name: true } },
    createdBy: { select: { id: true, fullName: true } },
  } as const;
  transactionWhere(
    ctx: FinanceCtx,
    q: Pick<TransactionQuery, 'type' | 'categoryId' | 'q' | 'from' | 'to'>,
  ): Prisma.TransactionWhereInput {
    if (q.from) calendarDate(q.from, false, 'from');
    if (q.to) calendarDate(q.to, false, 'to');
    if (q.from && q.to && q.from > q.to)
      throw new ApiError(400, 'validation_failed', 'from must be on or before to.', [
        { field: 'from', message: 'must be on or before to' },
      ]);
    const where: Prisma.TransactionWhereInput = {
      householdId: ctx.householdId,
      deletedAt: null,
      ...(q.type ? { type: q.type } : {}),
      ...(q.categoryId ? { categoryId: q.categoryId } : {}),
      ...(q.q
        ? { description: { contains: q.q.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' } }
        : {}),
      date: {
        ...(q.from ? { gte: calendarDate(q.from, false, 'from') } : {}),
        ...(q.to ? { lte: calendarDate(q.to, false, 'to') } : {}),
      },
    };
    return where;
  }
  async transactions(ctx: FinanceCtx, q: TransactionQuery) {
    const page = q.page ? parseInt(q.page, 10) : 1,
      limit = q.limit ? parseInt(q.limit, 10) : 25;
    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100
    )
      throw new ApiError(400, 'validation_failed', 'Invalid pagination.');
    const where = this.transactionWhere(ctx, q);
    const [total, rows] = await this.prisma.db.$transaction([
      this.prisma.db.transaction.count({ where }),
      this.prisma.db.transaction.findMany({
        where,
        include: this.transactionInclude,
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    return { items: rows.map((row) => this.serializeTransaction(ctx, row)), page, limit, total };
  }
  async transaction(ctx: FinanceCtx, id: string) {
    const row = await this.prisma.db.transaction.findFirst({
      where: { id, householdId: ctx.householdId, deletedAt: null },
      include: this.transactionInclude,
    });
    if (!row) throw missing();
    return this.serializeTransaction(ctx, row);
  }
  async createTransaction(ctx: FinanceCtx, dto: CreateTransactionDto, key: string) {
    this.idempotency.validate(key);
    const amount = money(dto.amount),
      date = calendarDate(dto.date);
    return this.idempotency.run(
      ctx,
      'transaction.create',
      key,
      {
        type: dto.type,
        amount: amount.toFixed(2),
        description: dto.description,
        categoryId: dto.categoryId,
        method: dto.method,
        date: dto.date,
      },
      (id) => this.transaction(ctx, id),
      async (tx) => {
        await this.lockedCategory(tx, ctx, dto.categoryId, dto.type);
        const row = await tx.transaction.create({
          data: {
            householdId: ctx.householdId,
            categoryId: dto.categoryId,
            type: dto.type,
            amount,
            date,
            description: dto.description,
            method: dto.method,
            createdByUserId: ctx.userId,
          },
        });
        if (row.type === 'expense')
          await this.notifications.budgetCrossing(
            tx,
            ctx.householdId,
            row.categoryId,
            row.date,
            this.clock.now(),
          );
        await this.audit.record(
          {
            action: 'transaction.create',
            outcome: 'success',
            actorUserId: ctx.userId,
            householdId: ctx.householdId,
            targetType: 'transaction',
            targetId: row.id,
            requestId: ctx.requestId,
            metadata: { type: row.type, categoryId: row.categoryId },
          },
          tx,
        );
        return row.id;
      },
    );
  }
  private async mutableTransaction(ctx: FinanceCtx, id: string) {
    const row = await this.prisma.db.transaction.findFirst({
      where: { id, householdId: ctx.householdId, deletedAt: null },
    });
    if (!row) throw missing();
    if (!this.canManage(ctx) && row.createdByUserId !== ctx.userId)
      throw new ApiError(403, 'forbidden', 'You cannot change this transaction.');
    if (row.sourceId)
      throw new ApiError(422, 'linked_record', 'Change this record through its source workflow.');
    return row;
  }
  async patchTransaction(ctx: FinanceCtx, id: string, dto: PatchTransactionDto) {
    const old = await this.mutableTransaction(ctx, id);
    if (dto.type && dto.type !== old.type)
      throw new ApiError(422, 'immutable_type', 'Transaction type cannot change.');
    const amount = dto.amount !== undefined ? money(dto.amount) : undefined;
    const date = dto.date !== undefined ? calendarDate(dto.date) : undefined;
    await this.prisma.db.$transaction(async (tx) => {
      if (dto.categoryId !== undefined)
        await this.lockedCategory(tx, ctx, dto.categoryId, old.type);
      // Conditional on not-deleted so a concurrent delete wins cleanly instead of being edited.
      const updated = await tx.transaction.updateMany({
        where: { id, householdId: ctx.householdId, deletedAt: null },
        data: {
          ...(amount !== undefined ? { amount } : {}),
          ...(dto.description !== undefined ? { description: dto.description } : {}),
          ...(dto.categoryId !== undefined ? { categoryId: dto.categoryId } : {}),
          ...(dto.method !== undefined ? { method: dto.method } : {}),
          ...(date !== undefined ? { date } : {}),
          updatedByUserId: ctx.userId,
          updatedAt: this.clock.now(),
        },
      });
      if (updated.count !== 1) throw missing();
      if (old.type === 'expense') {
        await this.notifications.budgetCrossing(
          tx,
          ctx.householdId,
          old.categoryId,
          old.date,
          this.clock.now(),
        );
        await this.notifications.budgetCrossing(
          tx,
          ctx.householdId,
          dto.categoryId ?? old.categoryId,
          date ?? old.date,
          this.clock.now(),
        );
      }
      await this.audit.record(
        {
          action: 'transaction.update',
          outcome: 'success',
          actorUserId: ctx.userId,
          householdId: ctx.householdId,
          targetType: 'transaction',
          targetId: id,
          requestId: ctx.requestId,
          metadata: { type: old.type, categoryId: dto.categoryId ?? old.categoryId },
        },
        tx,
      );
    });
    return this.transaction(ctx, id);
  }
  async deleteTransaction(ctx: FinanceCtx, id: string) {
    const old = await this.mutableTransaction(ctx, id);
    await this.prisma.db.$transaction(async (tx) => {
      const deleted = await tx.transaction.updateMany({
        where: { id, householdId: ctx.householdId, deletedAt: null },
        data: { deletedAt: this.clock.now(), deletedByUserId: ctx.userId },
      });
      if (deleted.count !== 1) throw missing();
      if (old.type === 'expense')
        await this.notifications.budgetCrossing(
          tx,
          ctx.householdId,
          old.categoryId,
          old.date,
          this.clock.now(),
        );
      await this.audit.record(
        {
          action: 'transaction.delete',
          outcome: 'success',
          actorUserId: ctx.userId,
          householdId: ctx.householdId,
          targetType: 'transaction',
          targetId: id,
          requestId: ctx.requestId,
          metadata: { type: old.type, categoryId: old.categoryId },
        },
        tx,
      );
    });
  }
  private budgetItem(
    row: {
      id: string;
      categoryId: string;
      category: { name: string };
      periodMonth: Date;
      allocated: Prisma.Decimal;
    },
    spent: Prisma.Decimal,
  ) {
    const remaining = row.allocated.minus(spent);
    return {
      id: row.id,
      categoryId: row.categoryId,
      categoryName: row.category.name,
      periodMonth: dateString(row.periodMonth),
      allocated: moneyString(row.allocated),
      spent: moneyString(spent),
      remaining: moneyString(remaining),
      percentUsed: row.allocated.isZero() ? '0.0' : spent.div(row.allocated).mul(100).toFixed(1),
      over: spent.gt(row.allocated),
    };
  }
  async budgets(ctx: FinanceCtx, month?: string) {
    const period = month ?? monthOf(nairobiToday(this.clock.now()));
    calendarDate(period, true, 'periodMonth');
    const rows = await this.prisma.db.budget.findMany({
      where: { householdId: ctx.householdId, periodMonth: calendarDate(period) },
      include: { category: { select: { name: true } } },
      orderBy: [{ category: { name: 'asc' } }, { id: 'asc' }],
    });
    const sums = await this.prisma.db.transaction.groupBy({
      by: ['categoryId'],
      where: {
        householdId: ctx.householdId,
        type: 'expense',
        deletedAt: null,
        date: { gte: calendarDate(period), lt: new Date(`${nextMonth(period)}T00:00:00.000Z`) },
        categoryId: { in: rows.map((row) => row.categoryId) },
      },
      _sum: { amount: true },
    });
    const spentBy = new Map(sums.map((s) => [s.categoryId, s._sum.amount ?? zero()]));
    const items = rows.map((row) => this.budgetItem(row, spentBy.get(row.categoryId) ?? zero()));
    const allocated = rows.reduce((sum, row) => sum.plus(row.allocated), zero());
    const spent = sums.reduce((sum, row) => sum.plus(row._sum.amount ?? zero()), zero());
    return {
      items,
      page: 1,
      limit: items.length,
      total: items.length,
      totals: {
        allocated: moneyString(allocated),
        spent: moneyString(spent),
        remaining: moneyString(allocated.minus(spent)),
      },
    };
  }
  /**
   * D07: copy last month's allocations into `periodMonth`. Categories that already have a budget
   * there, and archived categories, are left alone. All or nothing.
   */
  async copyPreviousBudgets(ctx: FinanceCtx, periodMonth: string) {
    const target = calendarDate(periodMonth, true, 'periodMonth');
    const previous = new Date(target);
    previous.setUTCMonth(previous.getUTCMonth() - 1);
    return this.prisma.db.$transaction(async (tx) => {
      const [source, existing] = await Promise.all([
        tx.budget.findMany({
          where: {
            householdId: ctx.householdId,
            periodMonth: previous,
            category: { archivedAt: null },
          },
        }),
        tx.budget.findMany({
          where: { householdId: ctx.householdId, periodMonth: target },
          select: { categoryId: true },
        }),
      ]);
      const have = new Set(existing.map((b) => b.categoryId));
      const missingRows = source.filter((b) => !have.has(b.categoryId));
      const created = await tx.budget.createMany({
        data: missingRows.map((b) => ({
          householdId: ctx.householdId,
          categoryId: b.categoryId,
          periodMonth: target,
          allocated: b.allocated,
          createdByUserId: ctx.userId,
        })),
        skipDuplicates: true,
      });
      if (created.count)
        await this.audit.record(
          {
            action: 'budget.create',
            outcome: 'success',
            actorUserId: ctx.userId,
            householdId: ctx.householdId,
            targetType: 'budget',
            requestId: ctx.requestId,
            metadata: { copiedFrom: dateString(previous), count: created.count },
          },
          tx,
        );
      return { copied: created.count, skipped: source.length - created.count };
    });
  }
  async budget(ctx: FinanceCtx, id: string) {
    const row = await this.prisma.db.budget.findFirst({
      where: { id, householdId: ctx.householdId },
      include: { category: { select: { name: true } } },
    });
    if (!row) throw missing();
    const sum = await this.prisma.db.transaction.aggregate({
      where: {
        householdId: ctx.householdId,
        categoryId: row.categoryId,
        type: 'expense',
        deletedAt: null,
        date: {
          gte: row.periodMonth,
          lt: new Date(`${nextMonth(dateString(row.periodMonth))}T00:00:00.000Z`),
        },
      },
      _sum: { amount: true },
    });
    return this.budgetItem(row, sum._sum.amount ?? zero());
  }
  async createBudget(ctx: FinanceCtx, dto: CreateBudgetDto) {
    const periodMonth = calendarDate(dto.periodMonth, true, 'periodMonth'),
      allocated = money(dto.allocated, false, 'allocated');
    try {
      const id = await this.prisma.db.$transaction(async (tx) => {
        await this.lockedCategory(tx, ctx, dto.categoryId, 'expense');
        const row = await tx.budget.create({
          data: {
            householdId: ctx.householdId,
            categoryId: dto.categoryId,
            periodMonth,
            allocated,
            createdByUserId: ctx.userId,
          },
        });
        await this.audit.record(
          {
            action: 'budget.create',
            outcome: 'success',
            actorUserId: ctx.userId,
            householdId: ctx.householdId,
            targetType: 'budget',
            targetId: row.id,
            requestId: ctx.requestId,
            metadata: { categoryId: row.categoryId },
          },
          tx,
        );
        return row.id;
      });
      return this.budget(ctx, id);
    } catch (error) {
      if (unique(error)) throw conflict();
      throw error;
    }
  }
  async patchBudget(ctx: FinanceCtx, id: string, dto: PatchBudgetDto) {
    const old = await this.prisma.db.budget.findFirst({
      where: { id, householdId: ctx.householdId },
    });
    if (!old) throw missing();
    await this.prisma.db.$transaction(async (tx) => {
      await tx.budget.update({
        where: { id },
        data: { allocated: money(dto.allocated, false, 'allocated') },
      });
      await this.audit.record(
        {
          action: 'budget.update',
          outcome: 'success',
          actorUserId: ctx.userId,
          householdId: ctx.householdId,
          targetType: 'budget',
          targetId: id,
          requestId: ctx.requestId,
          metadata: { categoryId: old.categoryId },
        },
        tx,
      );
    });
    return this.budget(ctx, id);
  }
  async deleteBudget(ctx: FinanceCtx, id: string) {
    const old = await this.prisma.db.budget.findFirst({
      where: { id, householdId: ctx.householdId },
    });
    if (!old) throw missing();
    await this.prisma.db.$transaction(async (tx) => {
      await tx.budgetAlertState.deleteMany({
        where: { householdId: ctx.householdId, budgetId: id },
      });
      await tx.budget.delete({ where: { id } });
      await this.audit.record(
        {
          action: 'budget.delete',
          outcome: 'success',
          actorUserId: ctx.userId,
          householdId: ctx.householdId,
          targetType: 'budget',
          targetId: id,
          requestId: ctx.requestId,
          metadata: { categoryId: old.categoryId },
        },
        tx,
      );
    });
  }
  async summary(ctx: FinanceCtx, q: SummaryQuery) {
    if (q.period && (q.from || q.to))
      throw new ApiError(400, 'validation_failed', 'Choose period or date range.');
    if ((q.from && !q.to) || (!q.from && q.to))
      throw new ApiError(400, 'validation_failed', 'Both from and to are required.');
    if (q.from) calendarDate(q.from, false, 'from');
    if (q.to) calendarDate(q.to, false, 'to');
    if (q.from && q.to && q.from > q.to)
      throw new ApiError(400, 'validation_failed', 'Invalid range.', [
        { field: 'from', message: 'must be on or before to' },
      ]);
    const current = monthOf(nairobiToday(this.clock.now()));
    const from = q.from ?? (q.period === 'all' ? null : current),
      to =
        q.to ??
        (q.period === 'all'
          ? null
          : dateString(
              new Date(new Date(`${nextMonth(current)}T00:00:00.000Z`).getTime() - 86400000),
            ));
    const where: Prisma.TransactionWhereInput = {
      householdId: ctx.householdId,
      deletedAt: null,
      ...(from && to ? { date: { gte: calendarDate(from), lte: calendarDate(to) } } : {}),
    };
    const groups = await this.prisma.db.transaction.groupBy({
      by: ['categoryId', 'type'],
      where,
      _sum: { amount: true },
    });
    const categories = await this.prisma.db.category.findMany({
      where: { householdId: ctx.householdId, id: { in: groups.map((g) => g.categoryId) } },
    });
    const names = new Map(categories.map((c) => [c.id, c.name]));
    const byCategory = groups.map((g) => ({
      categoryId: g.categoryId,
      name: names.get(g.categoryId) ?? '',
      type: g.type,
      total: moneyString(g._sum.amount ?? zero()),
    }));
    const income = groups
      .filter((g) => g.type === 'income')
      .reduce((s, g) => s.plus(g._sum.amount ?? zero()), zero());
    const expenses = groups
      .filter((g) => g.type === 'expense')
      .reduce((s, g) => s.plus(g._sum.amount ?? zero()), zero());
    const first = new Date(calendarDate(current));
    first.setUTCMonth(first.getUTCMonth() - 5);
    const monthlyRows = await this.prisma.db.$queryRaw<
      Array<{ month: string; type: CategoryType; total: Prisma.Decimal }>
    >`SELECT to_char(date,'YYYY-MM') AS month,type,SUM(amount) AS total FROM transactions WHERE household_id=${ctx.householdId}::uuid AND deleted_at IS NULL AND date>=${first} AND date<${new Date(`${nextMonth(current)}T00:00:00.000Z`)} GROUP BY 1,2`;
    const months = Array.from({ length: 6 }, (_, i) => {
      const d = new Date(first);
      d.setUTCMonth(d.getUTCMonth() + i);
      return dateString(d).slice(0, 7);
    });
    return {
      from,
      to,
      income: moneyString(income),
      expenses: moneyString(expenses),
      net: moneyString(income.minus(expenses)),
      byCategory,
      monthly: months.map((month) => ({
        month,
        income: moneyString(
          monthlyRows.find((r) => r.month === month && r.type === 'income')?.total ?? zero(),
        ),
        expenses: moneyString(
          monthlyRows.find((r) => r.month === month && r.type === 'expense')?.total ?? zero(),
        ),
      })),
    };
  }
}
