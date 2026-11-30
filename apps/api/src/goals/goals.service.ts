import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@famfin/db';
import type { Goal, GoalContribution } from '@famfin/db';
import { CLOCK } from '../config/env.token.js';
import { AuditService } from '../common/audit.service.js';
import type { Db } from '../common/audit.service.js';
import type { Clock } from '../common/clock.js';
import { ApiError } from '../common/errors.js';
import { archived, hasHistory, missing, pageLimit } from '../common/finance-operations.js';
import { IdempotencyService } from '../common/idempotency.service.js';
import { PrismaService } from '../common/prisma.service.js';
import type { FinanceCtx } from '../finance/finance.service.js';
import { calendarDate, dateString, money, moneyString, nairobiToday } from '../finance/values.js';
import type { ContributeDto, CreateGoalDto, GoalQuery, PatchGoalDto, ReverseDto } from './dto.js';

@Injectable()
export class GoalsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(IdempotencyService) private readonly keys: IdempotencyService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}
  private output(row: Goal) {
    return {
      id: row.id,
      name: row.name,
      target: moneyString(row.target),
      targetDate: row.targetDate ? dateString(row.targetDate) : null,
      openingSaved: moneyString(row.openingSaved),
      saved: moneyString(row.saved),
      remaining: moneyString(row.target.minus(row.saved)),
      percentSaved: row.saved.div(row.target).mul(100).toFixed(1),
      archived: !!row.archivedAt,
      createdAt: row.createdAt.toISOString(),
    };
  }
  private contributionOutput(row: GoalContribution & { actor: { id: string; fullName: string } }) {
    return {
      id: row.id,
      goalId: row.goalId,
      amount: moneyString(row.amount),
      date: dateString(row.date),
      actor: { userId: row.actor.id, name: row.actor.fullName },
      reversed: !!row.reversedAt,
      reversedAt: row.reversedAt?.toISOString() ?? null,
      reversalReason: row.reversalReason,
      createdAt: row.createdAt.toISOString(),
    };
  }
  private async locked(tx: Db, ctx: FinanceCtx, id: string) {
    const rows = await tx.$queryRaw<
      { id: string; archived_at: Date | null; saved: Prisma.Decimal; target: Prisma.Decimal }[]
    >`SELECT id,archived_at,saved,target FROM goals WHERE id=${id}::uuid AND household_id=${ctx.householdId}::uuid FOR UPDATE`;
    if (!rows[0]) throw missing();
    return rows[0];
  }
  private async refreshSaved(tx: Db, ctx: FinanceCtx, id: string) {
    await tx.$executeRaw`UPDATE goals SET saved=opening_saved+COALESCE((SELECT SUM(amount) FROM goal_contributions WHERE household_id=${ctx.householdId}::uuid AND goal_id=${id}::uuid AND reversed_at IS NULL),0), updated_at=${this.clock.now()} WHERE id=${id}::uuid AND household_id=${ctx.householdId}::uuid`;
  }
  async list(ctx: FinanceCtx, q: GoalQuery) {
    const { page, limit } = pageLimit(q.page, q.limit),
      where = {
        householdId: ctx.householdId,
        ...(q.includeArchived === 'true' ? {} : { archivedAt: null }),
      };
    const [total, rows, sums] = await this.prisma.db.$transaction([
      this.prisma.db.goal.count({ where }),
      this.prisma.db.goal.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.db.goal.aggregate({
        where: { householdId: ctx.householdId, archivedAt: null },
        _sum: { saved: true, target: true },
      }),
    ]);
    return {
      items: rows.map((r) => this.output(r)),
      page,
      limit,
      total,
      totals: {
        saved: moneyString(sums._sum.saved ?? new Prisma.Decimal(0)),
        target: moneyString(sums._sum.target ?? new Prisma.Decimal(0)),
      },
    };
  }
  async get(ctx: FinanceCtx, id: string) {
    const row = await this.prisma.db.goal.findFirst({
      where: { id, householdId: ctx.householdId },
    });
    if (!row) throw missing();
    return this.output(row);
  }
  async create(ctx: FinanceCtx, dto: CreateGoalDto) {
    const name = dto.name.trim(),
      target = money(dto.target, true, 'target'),
      openingSaved = money(dto.alreadySaved ?? '0', false, 'alreadySaved');
    if (!name) throw new ApiError(400, 'validation_failed', 'Name is required.');
    if (openingSaved.gt(target))
      throw new ApiError(422, 'exceeds_target', 'Already saved exceeds the target.');
    const targetDate = dto.targetDate ? calendarDate(dto.targetDate, false, 'targetDate') : null;
    const id = await this.prisma.db.$transaction(async (tx) => {
      const row = await tx.goal.create({
        data: {
          householdId: ctx.householdId,
          createdByUserId: ctx.userId,
          name,
          target,
          targetDate,
          openingSaved,
          saved: openingSaved,
        },
      });
      await this.audit.record(
        {
          action: 'goal.create',
          outcome: 'success',
          actorUserId: ctx.userId,
          householdId: ctx.householdId,
          targetType: 'goal',
          targetId: row.id,
          requestId: ctx.requestId,
        },
        tx,
      );
      return row.id;
    });
    return this.get(ctx, id);
  }
  async patch(ctx: FinanceCtx, id: string, dto: PatchGoalDto) {
    const target = dto.target === undefined ? undefined : money(dto.target, true, 'target'),
      targetDate =
        dto.targetDate === undefined
          ? undefined
          : dto.targetDate === null
            ? null
            : calendarDate(dto.targetDate, false, 'targetDate');
    const name = dto.name?.trim();
    if (dto.name !== undefined && !name)
      throw new ApiError(400, 'validation_failed', 'Name is required.');
    await this.prisma.db.$transaction(async (tx) => {
      const old = await this.locked(tx, ctx, id);
      if (target && target.lt(old.saved))
        throw new ApiError(422, 'target_below_saved', 'Target cannot be below saved amount.');
      await tx.goal.update({
        where: { id },
        data: {
          ...(name ? { name } : {}),
          ...(target ? { target } : {}),
          ...(targetDate !== undefined ? { targetDate } : {}),
          ...(dto.archived === undefined
            ? {}
            : { archivedAt: dto.archived ? this.clock.now() : null }),
        },
      });
      await this.audit.record(
        {
          action: dto.archived ? 'goal.archive' : 'goal.update',
          outcome: 'success',
          actorUserId: ctx.userId,
          householdId: ctx.householdId,
          targetType: 'goal',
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
      if (await tx.goalContribution.count({ where: { householdId: ctx.householdId, goalId: id } }))
        throw hasHistory();
      await tx.goal.delete({ where: { id } });
      await this.audit.record(
        {
          action: 'goal.delete',
          outcome: 'success',
          actorUserId: ctx.userId,
          householdId: ctx.householdId,
          targetType: 'goal',
          targetId: id,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }
  async contributions(ctx: FinanceCtx, id: string, page?: string, limit?: string) {
    await this.get(ctx, id);
    const p = pageLimit(page, limit),
      where = { householdId: ctx.householdId, goalId: id };
    const [total, rows] = await this.prisma.db.$transaction([
      this.prisma.db.goalContribution.count({ where }),
      this.prisma.db.goalContribution.findMany({
        where,
        include: { actor: { select: { id: true, fullName: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (p.page - 1) * p.limit,
        take: p.limit,
      }),
    ]);
    return { items: rows.map((r) => this.contributionOutput(r)), ...p, total };
  }
  async contribution(ctx: FinanceCtx, goalId: string, id: string) {
    const row = await this.prisma.db.goalContribution.findFirst({
      where: { id, goalId, householdId: ctx.householdId },
      include: { actor: { select: { id: true, fullName: true } } },
    });
    if (!row) throw missing();
    return this.contributionOutput(row);
  }
  async contribute(ctx: FinanceCtx, id: string, dto: ContributeDto, key: string) {
    const amount = money(dto.amount),
      date = calendarDate(dto.date ?? nairobiToday(this.clock.now()));
    return this.keys.run(
      ctx,
      'goal.contribute',
      key,
      { goalId: id, amount: moneyString(amount), date: dateString(date) },
      (entryId) => this.contribution(ctx, id, entryId),
      async (tx) => {
        const goal = await this.locked(tx, ctx, id);
        if (goal.archived_at) throw archived();
        if (goal.saved.plus(amount).gt(goal.target))
          throw new ApiError(422, 'exceeds_target', 'Contribution exceeds the goal target.');
        const row = await tx.goalContribution.create({
          data: { householdId: ctx.householdId, goalId: id, actorUserId: ctx.userId, amount, date },
        });
        await this.refreshSaved(tx, ctx, id);
        await this.audit.record(
          {
            action: 'goal.contribute',
            outcome: 'success',
            actorUserId: ctx.userId,
            householdId: ctx.householdId,
            targetType: 'goal_contribution',
            targetId: row.id,
            requestId: ctx.requestId,
            metadata: { goalId: id },
          },
          tx,
        );
        return row.id;
      },
    );
  }
  async reverse(ctx: FinanceCtx, id: string, entryId: string, dto: ReverseDto, key: string) {
    return this.keys.run(
      ctx,
      'goal.reverse',
      key,
      { goalId: id, entryId, reason: dto.reason ?? null },
      (resourceId) => this.contribution(ctx, id, resourceId),
      async (tx) => {
        const goal = await this.locked(tx, ctx, id);
        if (goal.archived_at) throw archived();
        const changed = await tx.goalContribution.updateMany({
          where: { id: entryId, goalId: id, householdId: ctx.householdId, reversedAt: null },
          data: {
            reversedAt: this.clock.now(),
            reversedByUserId: ctx.userId,
            reversalReason: dto.reason ?? null,
          },
        });
        if (changed.count !== 1) {
          const found = await tx.goalContribution.findFirst({
            where: { id: entryId, goalId: id, householdId: ctx.householdId },
          });
          if (!found) throw missing();
          throw new ApiError(409, 'already_reversed', 'Contribution was already reversed.');
        }
        await this.refreshSaved(tx, ctx, id);
        await this.audit.record(
          {
            action: 'goal.reverse',
            outcome: 'success',
            actorUserId: ctx.userId,
            householdId: ctx.householdId,
            targetType: 'goal_contribution',
            targetId: entryId,
            requestId: ctx.requestId,
            metadata: { goalId: id },
          },
          tx,
        );
        return entryId;
      },
    );
  }
}
