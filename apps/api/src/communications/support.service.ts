import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service.js';
import { AuditService } from '../common/audit.service.js';
import { OutboxService } from '../common/outbox.service.js';
import { RateLimitService } from '../common/rate-limit.service.js';
import { CLOCK } from '../config/env.token.js';
import type { Clock } from '../common/clock.js';
import type { Db } from '../common/audit.service.js';
import { ApiError } from '../common/errors.js';
import { missing, pageLimit } from '../common/finance-operations.js';
import type { MessageDto, TicketDto, TicketQuery } from './dto.js';

@Injectable()
export class SupportService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(OutboxService) private readonly outbox: OutboxService,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}
  private async throttle(userId: string) {
    if (!(await this.limits.allow('support-write', userId, 20, 3600)))
      throw new ApiError(429, 'rate_limited', 'Too many support messages. Try again later.');
  }
  private async alert(
    db: Db,
    ticketId: string,
    messageId: string,
    customerId: string,
    founder: boolean,
  ) {
    // No support text, subject or customer identity in email variables or audits.
    const owner = founder
      ? null
      : await db.platformOwner.findFirst({
          where: { revokedAt: null, user: { status: 'active', emailVerifiedAt: { not: null } } },
          select: { userId: true },
        });
    const recipientUserId = founder ? customerId : owner?.userId;
    if (recipientUserId)
      await this.outbox.enqueueEmail(db, {
        template: 'support_reply',
        recipientUserId,
        variables: { ticketId, messageId, audience: founder ? 'customer' : 'founder' },
        dedupeKey: `support:${messageId}:${recipientUserId}`,
        now: this.clock.now(),
      });
  }
  async list(userId: string, query: TicketQuery, founder = false) {
    const { page, limit } = pageLimit(query.page, query.limit);
    const where = {
      ...(founder ? {} : { userId }),
      ...(query.status ? { status: query.status } : {}),
    };
    return this.prisma.db.$transaction(async (tx) => {
      const [items, total] = await Promise.all([
        tx.supportTicket.findMany({
          where,
          skip: (page - 1) * limit,
          take: limit,
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
          select: {
            id: true,
            subject: true,
            category: true,
            status: true,
            createdAt: true,
            updatedAt: true,
          },
        }),
        tx.supportTicket.count({ where }),
      ]);
      if (founder)
        await this.audit.record(
          { action: 'admin.support.list', outcome: 'success', actorUserId: userId },
          tx,
        );
      return { items, total, page, limit };
    });
  }
  async detail(userId: string, id: string, query: TicketQuery, founder = false) {
    const { page, limit } = pageLimit(query.page, query.limit);
    return this.prisma.db.$transaction(async (tx) => {
      const ticket = await tx.supportTicket.findFirst({
        where: { id, ...(founder ? {} : { userId }) },
      });
      if (!ticket) throw missing();
      const [items, total] = await Promise.all([
        tx.supportMessage.findMany({
          where: { ticketId: id },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          skip: (page - 1) * limit,
          take: limit,
          select: { id: true, authorKind: true, body: true, createdAt: true },
        }),
        tx.supportMessage.count({ where: { ticketId: id } }),
      ]);
      if (founder)
        await this.audit.record(
          {
            action: 'admin.support.read',
            outcome: 'success',
            actorUserId: userId,
            targetType: 'support_ticket',
            targetId: id,
          },
          tx,
        );
      return {
        id,
        subject: ticket.subject,
        category: ticket.category,
        status: ticket.status,
        messages: { items, total, page, limit },
      };
    });
  }
  async create(userId: string, dto: TicketDto) {
    await this.throttle(userId);
    return this.prisma.db.$transaction(async (tx) => {
      const ticket = await tx.supportTicket.create({
        data: {
          userId,
          subject: dto.subject,
          category: dto.category ?? null,
          updatedAt: this.clock.now(),
        },
      });
      const message = await tx.supportMessage.create({
        data: {
          ticketId: ticket.id,
          authorUserId: userId,
          authorKind: 'customer',
          body: dto.body,
          createdAt: this.clock.now(),
        },
      });
      await this.alert(tx, ticket.id, message.id, userId, false);
      await this.audit.record(
        {
          action: 'support.create',
          outcome: 'success',
          actorUserId: userId,
          targetType: 'support_ticket',
          targetId: ticket.id,
        },
        tx,
      );
      return { id: ticket.id, status: ticket.status };
    });
  }
  async reply(userId: string, id: string, dto: MessageDto, founder = false) {
    await this.throttle(userId);
    return this.prisma.db.$transaction(async (tx) => {
      // Serialize status changes and replies; ownership is checked in the locked query itself.
      const locked = founder
        ? await tx.$queryRaw<
            { id: string }[]
          >`SELECT id FROM support_tickets WHERE id=${id}::uuid FOR UPDATE`
        : await tx.$queryRaw<
            { id: string }[]
          >`SELECT id FROM support_tickets WHERE id=${id}::uuid AND user_id=${userId}::uuid FOR UPDATE`;
      if (!locked.length) throw missing();
      const ticket = await tx.supportTicket.update({
        where: { id },
        data: { status: founder ? 'awaiting_customer' : 'open', updatedAt: this.clock.now() },
      });
      const message = await tx.supportMessage.create({
        data: {
          ticketId: id,
          authorUserId: userId,
          authorKind: founder ? 'founder' : 'customer',
          body: dto.body,
          createdAt: this.clock.now(),
        },
      });
      await this.alert(tx, id, message.id, ticket.userId, founder);
      await this.audit.record(
        {
          action: founder ? 'admin.support.reply' : 'support.reply',
          outcome: 'success',
          actorUserId: userId,
          targetType: 'support_ticket',
          targetId: id,
        },
        tx,
      );
      return { id, status: ticket.status };
    });
  }
  async state(userId: string, id: string, status: string) {
    return this.prisma.db.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM support_tickets WHERE id=${id}::uuid FOR UPDATE`;
      if (!locked.length) throw missing();
      await tx.supportTicket.update({
        where: { id },
        data: { status, updatedAt: this.clock.now() },
      });
      await this.audit.record(
        {
          action: 'admin.support.state',
          outcome: 'success',
          actorUserId: userId,
          targetType: 'support_ticket',
          targetId: id,
          metadata: { status },
        },
        tx,
      );
      return { id, status };
    });
  }
}
