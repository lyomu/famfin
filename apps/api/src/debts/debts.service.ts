import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@famfin/db';
import type { Debt, DebtRepayment } from '@famfin/db';
import { CLOCK } from '../config/env.token.js';
import { AuditService } from '../common/audit.service.js';
import type { Db } from '../common/audit.service.js';
import type { Clock } from '../common/clock.js';
import { ApiError } from '../common/errors.js';
import { archived, hasHistory, missing, pageLimit } from '../common/finance-operations.js';
import { IdempotencyService } from '../common/idempotency.service.js';
import { PrismaService } from '../common/prisma.service.js';
import { FinanceService } from '../finance/finance.service.js';
import type { FinanceCtx } from '../finance/finance.service.js';
import { calendarDate, dateString, money, moneyString, nairobiToday } from '../finance/values.js';
import type { CreateDebtDto, DebtQuery, PatchDebtDto, RepayDto, ReverseDto } from './dto.js';
import { NotificationService } from '../notifications/notification.service.js';

@Injectable()
export class DebtsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(IdempotencyService) private readonly keys: IdempotencyService,
    @Inject(FinanceService) private readonly finance: FinanceService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(NotificationService) private readonly notifications: NotificationService,
  ) {}
  private output(row: Debt) {
    return {
      id: row.id,
      name: row.name,
      original: moneyString(row.original),
      openingBalance: moneyString(row.openingBalance),
      balance: moneyString(row.balance),
      paid: moneyString(row.openingBalance.minus(row.balance)),
      monthlyPayment: moneyString(row.monthlyPayment),
      dueDate: dateString(row.dueDate),
      status: row.balance.isZero() ? 'paid_off' : 'active',
      archived: !!row.archivedAt,
      createdAt: row.createdAt.toISOString(),
    };
  }
  private repaymentOutput(
    row: DebtRepayment & {
      actor: { id: string; fullName: string };
      transaction: { category: { name: string } };
    },
  ) {
    return {
      id: row.id,
      debtId: row.debtId,
      amount: moneyString(row.amount),
      date: dateString(row.date),
      method: row.method,
      transactionId: row.transactionId,
      categoryName: row.transaction.category.name,
      actor: { userId: row.actor.id, name: row.actor.fullName },
      reversed: !!row.reversedAt,
      reversedAt: row.reversedAt?.toISOString() ?? null,
      reversalReason: row.reversalReason,
      createdAt: row.createdAt.toISOString(),
    };
  }
  private include = {
    actor: { select: { id: true, fullName: true } },
    transaction: { include: { category: { select: { name: true } } } },
  } as const;
  private async locked(tx: Db, ctx: FinanceCtx, id: string) {
    const rows = await tx.$queryRaw<
      { id: string; name: string; archived_at: Date | null; balance: Prisma.Decimal }[]
    >`SELECT id,name,archived_at,balance FROM debts WHERE id=${id}::uuid AND household_id=${ctx.householdId}::uuid FOR UPDATE`;
    if (!rows[0]) throw missing();
    return rows[0];
  }
  private async refreshBalance(tx: Db, ctx: FinanceCtx, id: string) {
    await tx.$executeRaw`UPDATE debts SET balance=opening_balance-COALESCE((SELECT SUM(amount) FROM debt_repayments WHERE household_id=${ctx.householdId}::uuid AND debt_id=${id}::uuid AND reversed_at IS NULL),0), updated_at=${this.clock.now()} WHERE id=${id}::uuid AND household_id=${ctx.householdId}::uuid`;
  }
  async list(ctx: FinanceCtx, q: DebtQuery) {
    const p = pageLimit(q.page, q.limit),
      where = {
        householdId: ctx.householdId,
        ...(q.includeArchived === 'true' ? {} : { archivedAt: null }),
      };
    const [total, rows, live] = await this.prisma.db.$transaction([
      this.prisma.db.debt.count({ where }),
      this.prisma.db.debt.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (p.page - 1) * p.limit,
        take: p.limit,
      }),
      this.prisma.db.debt.findMany({
        where: { householdId: ctx.householdId, archivedAt: null },
        select: { balance: true, openingBalance: true, monthlyPayment: true, dueDate: true },
      }),
    ]);
    const zero = new Prisma.Decimal(0);
    const open = live.filter((d) => !d.balance.isZero());
    const today = nairobiToday(this.clock.now());
    const due = open.map((d) => dateString(d.dueDate)).sort();
    return {
      items: rows.map((r) => this.output(r)),
      ...p,
      total,
      totals: {
        outstanding: moneyString(live.reduce((sum, d) => sum.plus(d.balance), zero)),
        monthlyObligations: moneyString(open.reduce((sum, d) => sum.plus(d.monthlyPayment), zero)),
        repaid: moneyString(
          live.reduce((sum, d) => sum.plus(d.openingBalance.minus(d.balance)), zero),
        ),
        overdueCount: due.filter((d) => d < today).length,
        nextDue: due.find((d) => d >= today) ?? null,
      },
    };
  }
  async get(ctx: FinanceCtx, id: string) {
    const row = await this.prisma.db.debt.findFirst({
      where: { id, householdId: ctx.householdId },
    });
    if (!row) throw missing();
    return this.output(row);
  }
  async create(ctx: FinanceCtx, dto: CreateDebtDto) {
    const name = dto.name.trim(),
      original = money(dto.original, true, 'original'),
      openingBalance = money(dto.balance ?? dto.original, false, 'balance'),
      monthlyPayment = money(dto.monthlyPayment, false, 'monthlyPayment'),
      dueDate = calendarDate(dto.dueDate, false, 'dueDate');
    if (!name) throw new ApiError(400, 'validation_failed', 'Name is required.');
    if (openingBalance.gt(original))
      throw new ApiError(422, 'invalid_balance', 'Balance cannot exceed original amount.');
    const id = await this.prisma.db.$transaction(async (tx) => {
      const row = await tx.debt.create({
        data: {
          householdId: ctx.householdId,
          createdByUserId: ctx.userId,
          name,
          original,
          openingBalance,
          balance: openingBalance,
          monthlyPayment,
          dueDate,
        },
      });
      await this.audit.record(
        {
          action: 'debt.create',
          outcome: 'success',
          actorUserId: ctx.userId,
          householdId: ctx.householdId,
          targetType: 'debt',
          targetId: row.id,
          requestId: ctx.requestId,
        },
        tx,
      );
      return row.id;
    });
    return this.get(ctx, id);
  }
  async patch(ctx: FinanceCtx, id: string, dto: PatchDebtDto) {
    const name = dto.name?.trim();
    if (dto.name !== undefined && !name)
      throw new ApiError(400, 'validation_failed', 'Name is required.');
    const original = dto.original === undefined ? undefined : money(dto.original, true, 'original'),
      openingBalance = dto.balance === undefined ? undefined : money(dto.balance, false, 'balance'),
      monthlyPayment =
        dto.monthlyPayment === undefined
          ? undefined
          : money(dto.monthlyPayment, false, 'monthlyPayment'),
      dueDate = dto.dueDate === undefined ? undefined : calendarDate(dto.dueDate, false, 'dueDate');
    await this.prisma.db.$transaction(async (tx) => {
      await this.locked(tx, ctx, id);
      const old = await tx.debt.findUniqueOrThrow({ where: { id } });
      if (original !== undefined || openingBalance !== undefined) {
        if (await tx.debtRepayment.count({ where: { householdId: ctx.householdId, debtId: id } }))
          throw new ApiError(422, 'has_history', 'Opening figures cannot change after repayments.');
        if ((openingBalance ?? old.openingBalance).gt(original ?? old.original))
          throw new ApiError(422, 'invalid_balance', 'Balance cannot exceed original amount.');
      }
      await tx.debt.update({
        where: { id },
        data: {
          ...(name ? { name } : {}),
          ...(original ? { original } : {}),
          ...(openingBalance ? { openingBalance, balance: openingBalance } : {}),
          ...(monthlyPayment ? { monthlyPayment } : {}),
          ...(dueDate ? { dueDate } : {}),
          ...(dto.archived === undefined
            ? {}
            : { archivedAt: dto.archived ? this.clock.now() : null }),
        },
      });
      await this.audit.record(
        {
          action: dto.archived ? 'debt.archive' : 'debt.update',
          outcome: 'success',
          actorUserId: ctx.userId,
          householdId: ctx.householdId,
          targetType: 'debt',
          targetId: id,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }
  async remove(ctx: FinanceCtx, id: string) {
    await this.prisma.db.$transaction(async (tx) => {
      await this.locked(tx, ctx, id);
      if (await tx.debtRepayment.count({ where: { householdId: ctx.householdId, debtId: id } }))
        throw hasHistory();
      await tx.debt.delete({ where: { id } });
      await this.audit.record(
        {
          action: 'debt.delete',
          outcome: 'success',
          actorUserId: ctx.userId,
          householdId: ctx.householdId,
          targetType: 'debt',
          targetId: id,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }
  async repayments(ctx: FinanceCtx, id: string, page?: string, limit?: string) {
    await this.get(ctx, id);
    const p = pageLimit(page, limit),
      where = { householdId: ctx.householdId, debtId: id };
    const [total, rows] = await this.prisma.db.$transaction([
      this.prisma.db.debtRepayment.count({ where }),
      this.prisma.db.debtRepayment.findMany({
        where,
        include: this.include,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (p.page - 1) * p.limit,
        take: p.limit,
      }),
    ]);
    return { items: rows.map((r) => this.repaymentOutput(r)), ...p, total };
  }
  async repayment(ctx: FinanceCtx, debtId: string, id: string) {
    const row = await this.prisma.db.debtRepayment.findFirst({
      where: { id, debtId, householdId: ctx.householdId },
      include: this.include,
    });
    if (!row) throw missing();
    return this.repaymentOutput(row);
  }
  async repay(ctx: FinanceCtx, id: string, dto: RepayDto, key: string) {
    const amount = money(dto.amount),
      date = calendarDate(dto.date ?? nairobiToday(this.clock.now())),
      body = {
        debtId: id,
        amount: moneyString(amount),
        date: dateString(date),
        categoryId: dto.categoryId,
        method: dto.method,
      };
    return this.keys.run(
      ctx,
      'debt.repay',
      key,
      body,
      (entryId) => this.repayment(ctx, id, entryId),
      async (tx) => {
        const debt = await this.locked(tx, ctx, id);
        if (debt.archived_at) throw archived();
        if (amount.gt(debt.balance))
          throw new ApiError(422, 'exceeds_balance', 'Repayment exceeds outstanding balance.');
        await this.finance.lockedCategory(tx, ctx, dto.categoryId, 'expense');
        const entryId = randomUUID(),
          transactionId = randomUUID();
        await tx.transaction.create({
          data: {
            id: transactionId,
            householdId: ctx.householdId,
            categoryId: dto.categoryId,
            type: 'expense',
            amount,
            date,
            description: `Repayment: ${debt.name}`.slice(0, 200),
            method: dto.method,
            createdByUserId: ctx.userId,
            sourceType: 'debt_repayment',
            sourceId: entryId,
          },
        });
        await tx.debtRepayment.create({
          data: {
            id: entryId,
            householdId: ctx.householdId,
            debtId: id,
            actorUserId: ctx.userId,
            amount,
            date,
            method: dto.method,
            transactionId,
          },
        });
        await this.notifications.budgetCrossing(
          tx,
          ctx.householdId,
          dto.categoryId,
          date,
          this.clock.now(),
        );
        await this.refreshBalance(tx, ctx, id);
        await this.audit.record(
          {
            action: 'debt.repay',
            outcome: 'success',
            actorUserId: ctx.userId,
            householdId: ctx.householdId,
            targetType: 'debt_repayment',
            targetId: entryId,
            requestId: ctx.requestId,
            metadata: { debtId: id, transactionId, categoryId: dto.categoryId },
          },
          tx,
        );
        return entryId;
      },
    );
  }
  async reverse(ctx: FinanceCtx, id: string, entryId: string, dto: ReverseDto, key: string) {
    return this.keys.run(
      ctx,
      'debt.reverse',
      key,
      { debtId: id, entryId, reason: dto.reason ?? null },
      (resourceId) => this.repayment(ctx, id, resourceId),
      async (tx) => {
        const debt = await this.locked(tx, ctx, id);
        if (debt.archived_at) throw archived();
        const entry = await tx.debtRepayment.findFirst({
          where: { id: entryId, debtId: id, householdId: ctx.householdId },
        });
        if (!entry) throw missing();
        if (entry.reversedAt)
          throw new ApiError(409, 'already_reversed', 'Repayment was already reversed.');
        const changed = await tx.debtRepayment.updateMany({
          where: { id: entryId, debtId: id, householdId: ctx.householdId, reversedAt: null },
          data: {
            reversedAt: this.clock.now(),
            reversedByUserId: ctx.userId,
            reversalReason: dto.reason ?? null,
          },
        });
        if (changed.count !== 1)
          throw new ApiError(409, 'already_reversed', 'Repayment was already reversed.');
        const removed = await tx.transaction.updateMany({
          where: {
            id: entry.transactionId,
            householdId: ctx.householdId,
            sourceType: 'debt_repayment',
            sourceId: entryId,
            deletedAt: null,
          },
          data: { deletedAt: this.clock.now(), deletedByUserId: ctx.userId },
        });
        if (removed.count !== 1)
          throw new ApiError(
            409,
            'linked_record_conflict',
            'Linked expense could not be reversed.',
          );
        const linked = await tx.transaction.findFirst({
          where: { id: entry.transactionId, householdId: ctx.householdId },
          select: { categoryId: true },
        });
        if (linked)
          await this.notifications.budgetCrossing(
            tx,
            ctx.householdId,
            linked.categoryId,
            entry.date,
            this.clock.now(),
          );
        await this.refreshBalance(tx, ctx, id);
        await this.audit.record(
          {
            action: 'debt.reverse',
            outcome: 'success',
            actorUserId: ctx.userId,
            householdId: ctx.householdId,
            targetType: 'debt_repayment',
            targetId: entryId,
            requestId: ctx.requestId,
            metadata: { debtId: id, transactionId: entry.transactionId },
          },
          tx,
        );
        return entryId;
      },
    );
  }
}
