import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@famfin/db';
import type { Bill, BillPayment } from '@famfin/db';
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
import type { BillQuery, CreateBillDto, PatchBillDto, PayBillDto, ReverseDto } from './dto.js';
import { billStatus } from './status.js';
import { NotificationService } from '../notifications/notification.service.js';

@Injectable()
export class BillsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(IdempotencyService) private readonly keys: IdempotencyService,
    @Inject(FinanceService) private readonly finance: FinanceService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(NotificationService) private readonly notifications: NotificationService,
  ) {}
  private include = {
    category: { select: { name: true } },
    payments: { where: { reversedAt: null }, orderBy: { paidDate: 'desc' }, take: 1 },
  } as const;
  private output(
    row: Bill & { category: { name: string }; payments: BillPayment[] },
    today: string,
  ) {
    const payment = row.payments[0];
    return {
      id: row.id,
      name: row.name,
      categoryId: row.categoryId,
      categoryName: row.category.name,
      amount: moneyString(row.amount),
      dueDate: dateString(row.dueDate),
      status: billStatus(row.dueDate, !!payment, today),
      paidDate: payment ? dateString(payment.paidDate) : null,
      paymentId: payment?.id ?? null,
      archived: !!row.archivedAt,
      createdAt: row.createdAt.toISOString(),
    };
  }
  private paymentOutput(row: BillPayment & { actor: { id: string; fullName: string } }) {
    return {
      id: row.id,
      billId: row.billId,
      amount: moneyString(row.amount),
      paidDate: dateString(row.paidDate),
      method: row.method,
      transactionId: row.transactionId,
      actor: { userId: row.actor.id, name: row.actor.fullName },
      reversed: !!row.reversedAt,
      reversedAt: row.reversedAt?.toISOString() ?? null,
      reversalReason: row.reversalReason,
      createdAt: row.createdAt.toISOString(),
    };
  }
  private async locked(tx: Db, ctx: FinanceCtx, id: string) {
    const rows = await tx.$queryRaw<
      {
        id: string;
        name: string;
        category_id: string;
        amount: Prisma.Decimal;
        archived_at: Date | null;
      }[]
    >`SELECT id,name,category_id,amount,archived_at FROM bills WHERE id=${id}::uuid AND household_id=${ctx.householdId}::uuid FOR UPDATE`;
    if (!rows[0]) throw missing();
    return rows[0];
  }
  async list(ctx: FinanceCtx, q: BillQuery) {
    if (q.from) calendarDate(q.from, false, 'from');
    if (q.to) calendarDate(q.to, false, 'to');
    if (q.from && q.to && q.from > q.to)
      throw new ApiError(400, 'validation_failed', 'from must be before to.');
    const p = pageLimit(q.page, q.limit),
      today = nairobiToday(this.clock.now());
    const rows = await this.prisma.db.bill.findMany({
      where: {
        householdId: ctx.householdId,
        ...(q.includeArchived === 'true' ? {} : { archivedAt: null }),
        dueDate: {
          ...(q.from ? { gte: calendarDate(q.from) } : {}),
          ...(q.to ? { lte: calendarDate(q.to) } : {}),
        },
      },
      include: this.include,
    });
    const filtered = rows
      .map((row) => this.output(row, today))
      .filter((row) => !q.status || row.status === q.status);
    filtered.sort((a, b) => {
      const ap = a.status === 'paid',
        bp = b.status === 'paid';
      if (ap !== bp) return ap ? 1 : -1;
      if (ap && bp)
        return (b.paidDate ?? '').localeCompare(a.paidDate ?? '') || a.id.localeCompare(b.id);
      return a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id);
    });
    return {
      items: filtered.slice((p.page - 1) * p.limit, p.page * p.limit),
      ...p,
      total: filtered.length,
    };
  }
  async get(ctx: FinanceCtx, id: string) {
    const row = await this.prisma.db.bill.findFirst({
      where: { id, householdId: ctx.householdId },
      include: this.include,
    });
    if (!row) throw missing();
    return this.output(row, nairobiToday(this.clock.now()));
  }
  async create(ctx: FinanceCtx, dto: CreateBillDto) {
    const name = dto.name.trim(),
      amount = money(dto.amount),
      dueDate = calendarDate(dto.dueDate, false, 'dueDate');
    if (!name) throw new ApiError(400, 'validation_failed', 'Name is required.');
    const id = await this.prisma.db.$transaction(async (tx) => {
      await this.finance.lockedCategory(tx, ctx, dto.categoryId, 'expense');
      const row = await tx.bill.create({
        data: {
          householdId: ctx.householdId,
          createdByUserId: ctx.userId,
          name,
          categoryId: dto.categoryId,
          amount,
          dueDate,
        },
      });
      await this.audit.record(
        {
          action: 'bill.create',
          outcome: 'success',
          actorUserId: ctx.userId,
          householdId: ctx.householdId,
          targetType: 'bill',
          targetId: row.id,
          requestId: ctx.requestId,
          metadata: { categoryId: dto.categoryId },
        },
        tx,
      );
      return row.id;
    });
    return this.get(ctx, id);
  }
  async patch(ctx: FinanceCtx, id: string, dto: PatchBillDto) {
    const name = dto.name?.trim();
    if (dto.name !== undefined && !name)
      throw new ApiError(400, 'validation_failed', 'Name is required.');
    const amount = dto.amount === undefined ? undefined : money(dto.amount),
      dueDate = dto.dueDate === undefined ? undefined : calendarDate(dto.dueDate, false, 'dueDate');
    await this.prisma.db.$transaction(async (tx) => {
      await this.locked(tx, ctx, id);
      if (
        (dto.categoryId !== undefined || amount !== undefined || dueDate !== undefined) &&
        (await tx.billPayment.findFirst({
          where: { householdId: ctx.householdId, billId: id, reversedAt: null },
        }))
      )
        throw new ApiError(422, 'paid_bill', 'Reverse the payment before changing this bill.');
      if (dto.categoryId) await this.finance.lockedCategory(tx, ctx, dto.categoryId, 'expense');
      await tx.bill.update({
        where: { id },
        data: {
          ...(name ? { name } : {}),
          ...(dto.categoryId ? { categoryId: dto.categoryId } : {}),
          ...(amount ? { amount } : {}),
          ...(dueDate ? { dueDate } : {}),
          ...(dto.archived === undefined
            ? {}
            : { archivedAt: dto.archived ? this.clock.now() : null }),
        },
      });
      await this.audit.record(
        {
          action: dto.archived ? 'bill.archive' : 'bill.update',
          outcome: 'success',
          actorUserId: ctx.userId,
          householdId: ctx.householdId,
          targetType: 'bill',
          targetId: id,
          requestId: ctx.requestId,
          metadata: { categoryId: dto.categoryId ?? '' },
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }
  async remove(ctx: FinanceCtx, id: string) {
    await this.prisma.db.$transaction(async (tx) => {
      await this.locked(tx, ctx, id);
      if (await tx.billPayment.count({ where: { householdId: ctx.householdId, billId: id } }))
        throw hasHistory();
      await tx.bill.delete({ where: { id } });
      await this.audit.record(
        {
          action: 'bill.delete',
          outcome: 'success',
          actorUserId: ctx.userId,
          householdId: ctx.householdId,
          targetType: 'bill',
          targetId: id,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }
  async payments(ctx: FinanceCtx, id: string, page?: string, limit?: string) {
    await this.get(ctx, id);
    const p = pageLimit(page, limit),
      where = { householdId: ctx.householdId, billId: id };
    const [total, rows] = await this.prisma.db.$transaction([
      this.prisma.db.billPayment.count({ where }),
      this.prisma.db.billPayment.findMany({
        where,
        include: { actor: { select: { id: true, fullName: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (p.page - 1) * p.limit,
        take: p.limit,
      }),
    ]);
    return { items: rows.map((r) => this.paymentOutput(r)), ...p, total };
  }
  async payment(ctx: FinanceCtx, billId: string, id: string) {
    const row = await this.prisma.db.billPayment.findFirst({
      where: { id, billId, householdId: ctx.householdId },
      include: { actor: { select: { id: true, fullName: true } } },
    });
    if (!row) throw missing();
    return this.paymentOutput(row);
  }
  async pay(ctx: FinanceCtx, id: string, dto: PayBillDto, key: string) {
    const paidDate = calendarDate(
      dto.paidDate ?? nairobiToday(this.clock.now()),
      false,
      'paidDate',
    );
    return this.keys.run(
      ctx,
      'bill.pay',
      key,
      { billId: id, method: dto.method, paidDate: dateString(paidDate) },
      async (entryId) => ({
        bill: await this.get(ctx, id),
        payment: await this.payment(ctx, id, entryId),
      }),
      async (tx) => {
        const bill = await this.locked(tx, ctx, id);
        if (bill.archived_at) throw archived();
        if (
          await tx.billPayment.findFirst({
            where: { householdId: ctx.householdId, billId: id, reversedAt: null },
          })
        )
          throw new ApiError(409, 'already_paid', 'Bill is already paid.');
        await this.finance.lockedCategory(tx, ctx, bill.category_id, 'expense');
        const entryId = randomUUID(),
          transactionId = randomUUID();
        await tx.transaction.create({
          data: {
            id: transactionId,
            householdId: ctx.householdId,
            categoryId: bill.category_id,
            type: 'expense',
            amount: bill.amount,
            date: paidDate,
            description: `Bill: ${bill.name}`.slice(0, 200),
            method: dto.method,
            createdByUserId: ctx.userId,
            sourceType: 'bill_payment',
            sourceId: entryId,
          },
        });
        await tx.billPayment.create({
          data: {
            id: entryId,
            householdId: ctx.householdId,
            billId: id,
            actorUserId: ctx.userId,
            amount: bill.amount,
            paidDate,
            method: dto.method,
            transactionId,
          },
        });
        await this.notifications.budgetCrossing(
          tx,
          ctx.householdId,
          bill.category_id,
          paidDate,
          this.clock.now(),
        );
        await this.audit.record(
          {
            action: 'bill.pay',
            outcome: 'success',
            actorUserId: ctx.userId,
            householdId: ctx.householdId,
            targetType: 'bill_payment',
            targetId: entryId,
            requestId: ctx.requestId,
            metadata: { billId: id, transactionId, categoryId: bill.category_id },
          },
          tx,
        );
        return entryId;
      },
    );
  }
  async reverse(ctx: FinanceCtx, id: string, dto: ReverseDto, key: string) {
    return this.keys.run(
      ctx,
      'bill.reverse',
      key,
      { billId: id, reason: dto.reason ?? null },
      async () => this.get(ctx, id),
      async (tx) => {
        const bill = await this.locked(tx, ctx, id);
        if (bill.archived_at) throw archived();
        const payment = await tx.billPayment.findFirst({
          where: { householdId: ctx.householdId, billId: id, reversedAt: null },
        });
        if (!payment) throw new ApiError(409, 'not_paid', 'Bill has no active payment.');
        const changed = await tx.billPayment.updateMany({
          where: { id: payment.id, billId: id, householdId: ctx.householdId, reversedAt: null },
          data: {
            reversedAt: this.clock.now(),
            reversedByUserId: ctx.userId,
            reversalReason: dto.reason ?? null,
          },
        });
        if (changed.count !== 1) throw new ApiError(409, 'not_paid', 'Bill has no active payment.');
        const removed = await tx.transaction.updateMany({
          where: {
            id: payment.transactionId,
            householdId: ctx.householdId,
            sourceType: 'bill_payment',
            sourceId: payment.id,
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
        await this.notifications.budgetCrossing(
          tx,
          ctx.householdId,
          bill.category_id,
          payment.paidDate,
          this.clock.now(),
        );
        await this.audit.record(
          {
            action: 'bill.reverse',
            outcome: 'success',
            actorUserId: ctx.userId,
            householdId: ctx.householdId,
            targetType: 'bill_payment',
            targetId: payment.id,
            requestId: ctx.requestId,
            metadata: { billId: id, transactionId: payment.transactionId },
          },
          tx,
        );
        return payment.id;
      },
    );
  }
}
