import { Inject, Injectable } from '@nestjs/common';
import type { Env } from '@famfin/config';
import { Prisma } from '@famfin/db';
import type {
  AdminActivityKind,
  AdminActivityPage,
  AdminCell,
  AdminDetail,
  AdminOverview,
  AdminResource,
  AdminTable,
  DisplayCurrency,
  PlatformSettingsView,
} from '@famfin/contracts';
import { CLOCK, ENV } from '../config/env.token.js';
import type { Clock } from '../common/clock.js';
import { PrismaService } from '../common/prisma.service.js';
import { RedisService } from '../common/redis.service.js';
import { AuditService } from '../common/audit.service.js';
import { OutboxService } from '../common/outbox.service.js';
import {
  activityEvent,
  activityFilter,
  describeDevice,
  nairobiDate,
  nairobiDayStart,
} from './activity.js';
import { ApiError } from '../common/errors.js';
import { pageLimit } from '../common/finance-operations.js';
import { effectiveStatus } from '../entitlement/entitlement.js';
import { HealthService } from '../health/health.service.js';
import type { AdminActor } from './auth.service.js';
import type { AdminActionDto, AdminQuery, CreateHoldDto } from './dto.js';

type Row = Record<string, AdminCell>;
const iso = (d: Date | null) => d?.toISOString() ?? null;
const notFound = () => new ApiError(404, 'not_found', 'Operational record not found.');
const conflict = (message: string) => new ApiError(409, 'invalid_transition', message);
const errorCode = (value: string | null) =>
  value && /^[\w:.-]{1,80}$/.test(value) ? value : value ? 'delivery_error' : null;
const uuid = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i;
const contains = (value: string) => ({ contains: value, mode: 'insensitive' as const });
const DAY = 86_400_000;
const SUSPENSION_DAYS: Record<string, number> = { '24h': 1, '7d': 7, '30d': 30 };

@Injectable()
export class AdminOperationsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RedisService) private readonly redis: RedisService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(HealthService) private readonly health: HealthService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
    @Inject(OutboxService) private readonly outbox: OutboxService,
  ) {}

  async overview(): Promise<AdminOverview> {
    const db = this.prisma.db,
      now = this.clock.now();
    const [
      users,
      households,
      disabledUsers,
      suspendedHouseholds,
      pendingPrivacyRequests,
      failedEmails,
      paymentIssues,
      collected,
      subscriptionStates,
    ] = await Promise.all([
      db.user.count(),
      db.household.count(),
      db.user.count({ where: { status: 'disabled' } }),
      db.household.count({ where: { suspendedAt: { not: null } } }),
      db.dataRightsRequest.count({ where: { status: 'pending' } }),
      db.outboxEvent.count({ where: { status: 'failed' } }),
      db.paymentAttempt.count({ where: { status: { in: ['pending', 'reconciling'] } } }),
      db.invoice.aggregate({ where: { status: 'paid' }, _sum: { amount: true } }),
      db.$queryRaw<
        { status: string; count: number }[]
      >`SELECT state AS status, count(*)::int AS count FROM (
        SELECT CASE
          WHEN status='trialing' THEN CASE WHEN trial_ends_at > ${now} THEN 'trialing' ELSE 'expired' END
          WHEN status IN ('active','past_due') THEN CASE
            WHEN status='active' AND (current_period_end IS NULL OR current_period_end > ${now}) THEN 'active'
            WHEN cancel_at_period_end THEN 'canceled'
            WHEN COALESCE(grace_ends_at,current_period_end + interval '3 days') > ${now} THEN 'past_due'
            ELSE 'expired' END ELSE status::text END AS state FROM subscriptions
      ) s GROUP BY state ORDER BY state`,
    ]);
    const week = nairobiDayStart(now, 6),
      last30 = new Date(now.getTime() - 30 * DAY),
      previous30 = new Date(now.getTime() - 60 * DAY);
    const [newUserRows, newHouseholdRows, payments, attempts, pendingEmails, oldestEmail] =
      await Promise.all([
        db.user.findMany({ where: { createdAt: { gte: week } }, select: { createdAt: true } }),
        db.household.findMany({ where: { createdAt: { gte: week } }, select: { createdAt: true } }),
        db.paymentAttempt.findMany({
          where: { status: 'succeeded', completedAt: { gte: previous30 } },
          select: { completedAt: true, invoice: { select: { amount: true } } },
        }),
        db.paymentAttempt.groupBy({
          by: ['status'],
          where: { completedAt: { gte: last30 } },
          _count: { _all: true },
        }),
        db.outboxEvent.count({ where: { status: 'pending' } }),
        db.outboxEvent.findFirst({
          where: { status: 'pending' },
          orderBy: { createdAt: 'asc' },
          select: { createdAt: true },
        }),
      ]);
    // Running total at the end of each of the last 7 days, oldest first.
    const trend = (total: number, rows: { createdAt: Date }[]) =>
      Array.from({ length: 7 }, (_, i) => {
        const end = nairobiDayStart(now, 5 - i);
        return total - rows.filter((r) => r.createdAt >= end).length;
      });
    const zero = new Prisma.Decimal(0);
    const sum = (rows: typeof payments) =>
      rows.reduce((total, r) => total.plus(r.invoice.amount), zero);
    const byDay = new Map<string, Prisma.Decimal>();
    for (const r of payments) {
      const day = nairobiDate(r.completedAt!);
      byDay.set(day, (byDay.get(day) ?? zero).plus(r.invoice.amount));
    }
    const completed = attempts.reduce((n, a) => n + a._count._all, 0);
    const succeeded = attempts.find((a) => a.status === 'succeeded')?._count._all ?? 0;
    return {
      pendingEmails,
      oldestPendingEmailAt: iso(oldestEmail?.createdAt ?? null),
      newUsers: newUserRows.length,
      newHouseholds: newHouseholdRows.length,
      usersTrend: trend(users, newUserRows),
      householdsTrend: trend(households, newHouseholdRows),
      collectionsDaily: Array.from({ length: 30 }, (_, i) => {
        const date = nairobiDate(nairobiDayStart(now, 29 - i));
        return { date, amount: (byDay.get(date) ?? zero).toFixed(2) };
      }),
      collections30: sum(payments.filter((r) => r.completedAt! >= last30)).toFixed(2),
      collectionsPrevious30: sum(payments.filter((r) => r.completedAt! < last30)).toFixed(2),
      collectionRate: completed ? Math.round((succeeded / completed) * 100) : null,
      users,
      households,
      disabledUsers,
      suspendedHouseholds,
      pendingPrivacyRequests,
      failedEmails,
      paymentIssues,
      testCollections: collected._sum.amount?.toFixed(2) ?? '0.00',
      liveCollections: null,
      subscriptionStates,
    };
  }

  private table(
    title: string,
    columns: string[],
    items: Row[],
    total: number,
    page = 1,
    limit = 25,
  ): AdminTable {
    return {
      title,
      columns: columns.map((key) => ({
        key,
        label: key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()),
      })),
      items,
      total,
      page,
      limit,
    };
  }

  async list(resource: AdminResource, query: AdminQuery, id?: string): Promise<AdminTable> {
    const { page, limit } = pageLimit(query.page, query.limit),
      q = query.q?.trim() ?? '',
      status = query.status || undefined;
    const options = { skip: (page - 1) * limit, take: limit },
      db = this.prisma.db;
    const identity = id ? { id } : q && uuid.test(q) ? { id: q } : {};
    const exact = id || (uuid.test(q) ? q : undefined);
    switch (resource) {
      case 'users': {
        const where: Prisma.UserWhereInput = {
          ...identity,
          ...(status ? { status } : {}),
          ...(query.verified
            ? { emailVerifiedAt: query.verified === 'true' ? { not: null } : null }
            : {}),
          ...(!exact && q ? { OR: [{ email: contains(q) }, { fullName: contains(q) }] } : {}),
        };
        const [rows, total] = await Promise.all([
          db.user.findMany({
            where,
            ...options,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            select: {
              id: true,
              email: true,
              fullName: true,
              status: true,
              emailVerifiedAt: true,
              createdAt: true,
              suspendedUntil: true,
              memberships: {
                where: { status: 'active' },
                orderBy: { joinedAt: 'asc' },
                take: 1,
                select: { household: { select: { name: true } } },
              },
              sessions: {
                orderBy: { createdAt: 'desc' },
                take: 1,
                select: { createdAt: true },
              },
            },
          }),
          db.user.count({ where }),
        ]);
        return this.table(
          'Users',
          ['fullName', 'email', 'household', 'status', 'verified', 'lastActive', 'createdAt'],
          rows.map((r) => ({
            id: r.id,
            fullName: r.fullName,
            email: r.email,
            status: r.status,
            verified: !!r.emailVerifiedAt,
            household: r.memberships[0]?.household.name ?? null,
            lastActive: iso(r.sessions[0]?.createdAt ?? null),
            suspendedUntil: iso(r.suspendedUntil),
            createdAt: iso(r.createdAt),
          })),
          total,
          page,
          limit,
        );
      }
      case 'households': {
        const where: Prisma.HouseholdWhereInput = {
          ...identity,
          ...(!exact && q ? { name: contains(q) } : {}),
          ...(status === 'suspended'
            ? { suspendedAt: { not: null } }
            : status === 'active'
              ? { suspendedAt: null, closedAt: null }
              : status === 'closed'
                ? { closedAt: { not: null } }
                : {}),
        };
        const [rows, total] = await Promise.all([
          db.household.findMany({
            where,
            ...options,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            select: {
              id: true,
              name: true,
              ownerUserId: true,
              closedAt: true,
              suspendedAt: true,
              suspensionReason: true,
              createdAt: true,
            },
          }),
          db.household.count({ where }),
        ]);
        return this.table(
          'Households',
          ['name', 'status', 'createdAt'],
          rows.map((r) => ({
            id: r.id,
            name: r.name,
            ownerUserId: r.ownerUserId,
            status: r.closedAt ? 'closed' : r.suspendedAt ? 'suspended' : 'active',
            suspensionReason: r.suspensionReason,
            createdAt: iso(r.createdAt),
          })),
          total,
          page,
          limit,
        );
      }
      case 'subscriptions': {
        const states = ['trialing', 'active', 'past_due', 'expired', 'canceled'];
        if (status && !states.includes(status))
          throw new ApiError(400, 'validation_failed', 'Invalid stored subscription state.');
        const where: Prisma.SubscriptionWhereInput = {
          ...identity,
          ...(!exact && q ? { household: { name: contains(q) } } : {}),
          ...(status ? { status: status as 'active' } : {}),
        };
        const [rows, total] = await Promise.all([
          db.subscription.findMany({
            where,
            ...options,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            include: { household: { select: { name: true } } },
          }),
          db.subscription.count({ where }),
        ]);
        return this.table(
          'Subscriptions',
          ['household', 'plan', 'status', 'storedStatus', 'trialEndsAt', 'currentPeriodEnd'],
          rows.map((r) => ({
            id: r.id,
            householdId: r.householdId,
            household: r.household.name,
            plan: r.planCode,
            status: effectiveStatus(r, this.clock.now()),
            storedStatus: r.status,
            trialEndsAt: iso(r.trialEndsAt),
            currentPeriodEnd: iso(r.currentPeriodEnd),
            cancelAtPeriodEnd: r.cancelAtPeriodEnd,
          })),
          total,
          page,
          limit,
        );
      }
      case 'invoices': {
        const where: Prisma.InvoiceWhereInput = {
          ...identity,
          ...(status ? { status } : {}),
          ...(!exact && q ? { household: { name: contains(q) } } : {}),
        };
        const [rows, total] = await Promise.all([
          db.invoice.findMany({
            where,
            ...options,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            select: {
              id: true,
              householdId: true,
              household: { select: { name: true } },
              amount: true,
              currency: true,
              status: true,
              planCode: true,
              createdAt: true,
            },
          }),
          db.invoice.count({ where }),
        ]);
        return this.table(
          'Invoices',
          ['household', 'amount', 'currency', 'status', 'plan', 'createdAt'],
          rows.map((r) => ({
            id: r.id,
            householdId: r.householdId,
            household: r.household.name,
            amount: r.amount.toFixed(2),
            currency: r.currency,
            status: r.status,
            plan: r.planCode,
            createdAt: iso(r.createdAt),
          })),
          total,
          page,
          limit,
        );
      }
      case 'payments': {
        const where: Prisma.PaymentAttemptWhereInput = {
          ...identity,
          ...(status ? { status } : {}),
          ...(!exact && q ? { household: { name: contains(q) } } : {}),
        };
        const [rows, total] = await Promise.all([
          db.paymentAttempt.findMany({
            where,
            ...options,
            orderBy: [{ initiatedAt: 'desc' }, { id: 'desc' }],
            select: {
              id: true,
              householdId: true,
              invoiceId: true,
              household: { select: { name: true } },
              provider: true,
              status: true,
              msisdnMasked: true,
              receiptNumber: true,
              resultCode: true,
              initiatedAt: true,
              nextCheckAt: true,
              checkoutRequestId: true,
            },
          }),
          db.paymentAttempt.count({ where }),
        ]);
        return this.table(
          'Payment attempts',
          ['household', 'provider', 'status', 'phone', 'receipt', 'initiatedAt'],
          rows.map((r) => ({
            id: r.id,
            householdId: r.householdId,
            invoiceId: r.invoiceId,
            household: r.household.name,
            provider: r.provider,
            status: r.status,
            phone: r.msisdnMasked,
            receipt: r.receiptNumber
              ? `${r.receiptNumber.slice(0, 2)}***${r.receiptNumber.slice(-2)}`
              : null,
            resultCode: errorCode(r.resultCode),
            initiatedAt: iso(r.initiatedAt),
            nextCheckAt: iso(r.nextCheckAt),
            canRetry:
              this.env.BILLING_PROVIDER !== 'none' &&
              r.provider === (this.env.BILLING_PROVIDER === 'fake' ? 'fake' : 'mpesa') &&
              ['pending', 'reconciling'].includes(r.status) &&
              !!r.checkoutRequestId,
          })),
          total,
          page,
          limit,
        );
      }
      case 'emails': {
        if (status && !['pending', 'sent', 'failed', 'expired'].includes(status))
          throw new ApiError(400, 'validation_failed', 'Invalid delivery state.');
        const where: Prisma.OutboxEventWhereInput = {
          ...identity,
          type: { startsWith: 'email.', ...(!exact && q ? contains(q) : {}) },
          ...(status ? { status: status as 'pending' } : {}),
        };
        const [rows, total] = await Promise.all([
          db.outboxEvent.findMany({
            where,
            ...options,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            select: {
              id: true,
              type: true,
              status: true,
              attempts: true,
              lastError: true,
              createdAt: true,
              expiresAt: true,
              recipientUserId: true,
            },
          }),
          db.outboxEvent.count({ where }),
        ]);
        return this.table(
          'Email delivery',
          ['type', 'status', 'attempts', 'lastError', 'createdAt'],
          rows.map((r) => ({
            id: r.id,
            type: r.type,
            status: r.status,
            attempts: r.attempts,
            lastError: errorCode(r.lastError),
            createdAt: iso(r.createdAt),
            expiresAt: iso(r.expiresAt),
            canRetry:
              this.env.EMAIL_PROVIDER !== 'none' &&
              r.status === 'failed' &&
              !!r.lastError?.startsWith('send_failed:') &&
              !['email.otp_code', 'email.member_invited'].includes(r.type) &&
              !!r.recipientUserId &&
              (!r.expiresAt || r.expiresAt > this.clock.now()),
          })),
          total,
          page,
          limit,
        );
      }
      case 'privacy': {
        const where: Prisma.DataRightsRequestWhereInput = {
          ...identity,
          ...(status ? { status } : {}),
          ...(!exact && q ? { user: { email: contains(q) } } : {}),
        };
        const [rows, total] = await Promise.all([
          db.dataRightsRequest.findMany({
            where,
            ...options,
            orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
            select: {
              id: true,
              userId: true,
              householdId: true,
              type: true,
              status: true,
              requestedAt: true,
              resolvedAt: true,
              user: { select: { email: true } },
            },
          }),
          db.dataRightsRequest.count({ where }),
        ]);
        return this.table(
          'Privacy requests',
          ['email', 'type', 'status', 'requestedAt', 'resolvedAt'],
          rows.map((r) => ({
            id: r.id,
            userId: r.userId,
            householdId: r.householdId,
            email: r.user.email,
            type: r.type,
            status: r.status,
            requestedAt: iso(r.requestedAt),
            resolvedAt: iso(r.resolvedAt),
          })),
          total,
          page,
          limit,
        );
      }
      case 'holds': {
        const where: Prisma.RetentionHoldWhereInput = {
          ...identity,
          ...(status === 'active'
            ? {
                releasedAt: null,
                OR: [{ expiresAt: null }, { expiresAt: { gt: this.clock.now() } }],
              }
            : status === 'released'
              ? { releasedAt: { not: null } }
              : {}),
          ...(!exact && q ? { subjectType: contains(q) } : {}),
        };
        const [rows, total] = await Promise.all([
          db.retentionHold.findMany({
            where,
            ...options,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          }),
          db.retentionHold.count({ where }),
        ]);
        return this.table(
          'Preservation holds',
          ['subjectType', 'subjectId', 'status', 'expiresAt', 'createdAt'],
          rows.map((r) => ({
            id: r.id,
            subjectType: r.subjectType,
            subjectId: r.subjectId,
            reason: r.reason,
            status: r.releasedAt
              ? 'released'
              : r.expiresAt && r.expiresAt <= this.clock.now()
                ? 'expired'
                : 'active',
            expiresAt: iso(r.expiresAt),
            createdAt: iso(r.createdAt),
          })),
          total,
          page,
          limit,
        );
      }
      case 'audit': {
        // Only operational fields are selected. Financial metadata and arbitrary payloads never leave this boundary.
        const where: Prisma.AuditEventWhereInput = {
          ...identity,
          ...(status ? { outcome: status } : {}),
          ...(!exact && q ? { action: contains(q) } : {}),
        };
        const [rows, total] = await Promise.all([
          db.auditEvent.findMany({
            where,
            ...options,
            orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
            select: {
              id: true,
              action: true,
              outcome: true,
              actorUserId: true,
              targetType: true,
              targetId: true,
              requestId: true,
              occurredAt: true,
            },
          }),
          db.auditEvent.count({ where }),
        ]);
        return this.table(
          'Audit history',
          ['action', 'outcome', 'actorUserId', 'occurredAt'],
          rows.map((r) => ({ ...r, occurredAt: iso(r.occurredAt) })),
          total,
          page,
          limit,
        );
      }
    }
  }

  async detail(resource: AdminResource, id: string): Promise<AdminDetail> {
    const record = (await this.list(resource, {}, id)).items[0];
    if (!record) throw notFound();
    const related: AdminTable[] = [],
      db = this.prisma.db;
    if (resource === 'users' || resource === 'households') {
      const where = resource === 'users' ? { userId: id } : { householdId: id };
      const [members, total] = await Promise.all([
        db.householdMember.findMany({
          where,
          take: 100,
          orderBy: { id: 'asc' },
          select: {
            id: true,
            role: true,
            status: true,
            user: { select: { fullName: true } },
            household: { select: { name: true } },
          },
        }),
        db.householdMember.count({ where }),
      ]);
      related.push(
        this.table(
          'Memberships (first 100)',
          ['user', 'household', 'role', 'status'],
          members.map((r) => ({
            id: r.id,
            user: r.user.fullName,
            household: r.household.name,
            role: r.role,
            status: r.status,
          })),
          total,
          1,
          100,
        ),
      );
    }
    if (resource === 'users') {
      const now = this.clock.now(),
        where = { userId: id, revokedAt: null, rotatedAt: null, expiresAt: { gt: now } };
      const [sessions, total] = await Promise.all([
        db.refreshSession.findMany({
          where,
          take: 100,
          orderBy: { createdAt: 'desc' },
          select: { id: true, createdAt: true, expiresAt: true, userAgent: true },
        }),
        db.refreshSession.count({ where }),
      ]);
      const [user, failedLogins, tickets, openTickets, subscription] = await Promise.all([
        db.user.findUniqueOrThrow({
          where: { id },
          select: { suspensionReason: true, passwordResetRequiredAt: true },
        }),
        db.auditEvent.count({
          where: {
            actorUserId: id,
            action: 'auth.login_failed',
            occurredAt: { gte: new Date(now.getTime() - 30 * DAY) },
          },
        }),
        db.supportTicket.count({ where: { userId: id } }),
        db.supportTicket.count({ where: { userId: id, status: { not: 'closed' } } }),
        db.subscription.findFirst({
          where: { household: { members: { some: { userId: id, status: 'active' } } } },
          orderBy: { createdAt: 'asc' },
        }),
      ]);
      Object.assign(record, {
        suspensionReason: user.suspensionReason,
        passwordResetRequired: !!user.passwordResetRequiredAt,
        failedLogins30d: failedLogins,
        tickets,
        openTickets,
        plan: subscription?.planCode ?? null,
        subscriptionStatus: subscription ? effectiveStatus(subscription, now) : null,
        trialEndsAt: iso(subscription?.trialEndsAt ?? null),
        currentPeriodEnd: iso(subscription?.currentPeriodEnd ?? null),
      });
      related.push(
        this.table(
          'Customer sessions (first 100)',
          ['browser', 'system', 'createdAt', 'expiresAt'],
          sessions.map((r) => ({
            id: r.id,
            ...describeDevice(r.userAgent),
            createdAt: iso(r.createdAt),
            expiresAt: iso(r.expiresAt),
          })),
          total,
          1,
          100,
        ),
      );
    }
    if (resource === 'privacy') {
      const rows = await db.privacyReview.findMany({
        where: { requestId: id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 100,
      });
      related.push(
        this.table(
          'Review history (first 100)',
          ['decision', 'reason', 'evidenceReference', 'createdAt'],
          rows.map((r) => ({ ...r, createdAt: iso(r.createdAt) })),
          await db.privacyReview.count({ where: { requestId: id } }),
          1,
          100,
        ),
      );
    }
    if (resource === 'households') {
      const subscription = await db.subscription.findUnique({ where: { householdId: id } });
      if (subscription)
        related.push(
          this.table(
            'Subscription',
            ['plan', 'status', 'trialEndsAt', 'currentPeriodEnd'],
            [
              {
                id: subscription.id,
                plan: subscription.planCode,
                status: effectiveStatus(subscription, this.clock.now()),
                trialEndsAt: iso(subscription.trialEndsAt),
                currentPeriodEnd: iso(subscription.currentPeriodEnd),
              },
            ],
            1,
          ),
        );
    }
    if (resource === 'invoices') {
      const where = { invoiceId: id };
      const [rows, total] = await Promise.all([
        db.paymentAttempt.findMany({
          where,
          orderBy: [{ initiatedAt: 'desc' }, { id: 'desc' }],
          take: 100,
          select: {
            id: true,
            status: true,
            provider: true,
            msisdnMasked: true,
            initiatedAt: true,
            completedAt: true,
          },
        }),
        db.paymentAttempt.count({ where }),
      ]);
      related.push(
        this.table(
          'Payment attempts (first 100)',
          ['status', 'provider', 'phone', 'initiatedAt', 'completedAt'],
          rows.map((r) => ({
            id: r.id,
            status: r.status,
            provider: r.provider,
            phone: r.msisdnMasked,
            initiatedAt: iso(r.initiatedAt),
            completedAt: iso(r.completedAt),
          })),
          total,
          1,
          100,
        ),
      );
    }
    if (resource === 'payments') {
      const payment = await db.paymentAttempt.findUnique({
        where: { id },
        select: { checkoutRequestId: true },
      });
      if (payment?.checkoutRequestId) {
        const where = { checkoutRequestId: payment.checkoutRequestId };
        const [rows, total] = await Promise.all([
          db.providerEvent.findMany({
            where,
            orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
            take: 100,
            select: { id: true, outcome: true, receivedAt: true, processedAt: true },
          }),
          db.providerEvent.count({ where }),
        ]);
        related.push(
          this.table(
            'Provider evidence events (first 100)',
            ['outcome', 'receivedAt', 'processedAt'],
            rows.map((r) => ({
              ...r,
              outcome: errorCode(r.outcome),
              receivedAt: iso(r.receivedAt),
              processedAt: iso(r.processedAt),
            })),
            total,
            1,
            100,
          ),
        );
      }
    }
    if (resource === 'emails') {
      const where = { outboxEventId: id };
      const [rows, total] = await Promise.all([
        db.notificationLog.findMany({
          where,
          take: 100,
          orderBy: { createdAt: 'desc' },
          select: { id: true, status: true, recipientMasked: true, error: true, createdAt: true },
        }),
        db.notificationLog.count({ where }),
      ]);
      related.push(
        this.table(
          'Delivery history (first 100)',
          ['status', 'recipientMasked', 'error', 'createdAt'],
          rows.map((r) => ({ ...r, error: errorCode(r.error), createdAt: iso(r.createdAt) })),
          total,
          1,
          100,
        ),
      );
    }
    if (resource === 'audit') {
      const event = await db.auditEvent.findUnique({
        where: { id },
        select: { action: true, metadata: true },
      });
      if (
        event?.action.startsWith('admin.') &&
        event.metadata &&
        typeof event.metadata === 'object' &&
        !Array.isArray(event.metadata)
      ) {
        const reason = event.metadata.reason;
        if (typeof reason === 'string') record.reason = reason;
      }
    }
    return { record, related };
  }

  async action(
    resource: AdminResource,
    id: string,
    dto: AdminActionDto,
    actor: AdminActor,
    requestId?: string,
  ) {
    const now = this.clock.now();
    await this.prisma.db.$transaction(async (tx) => {
      let changed = 0;
      if (
        resource === 'users' &&
        ['suspend', 'reactivate', 'revoke_sessions', 'revoke_session'].includes(dto.action)
      ) {
        if (id === actor.userId)
          throw new ApiError(
            403,
            'self_lockout',
            'Use the operator recovery procedure for your own account.',
          );
        if (!(await tx.user.findUnique({ where: { id }, select: { id: true } }))) throw notFound();
        if (dto.action === 'revoke_session') {
          const session = await tx.refreshSession.findFirst({
            where: { id: dto.sessionId ?? id, userId: id, revokedAt: null },
            select: { familyId: true },
          });
          if (!session || !dto.sessionId) throw notFound();
          await tx.refreshSession.updateMany({
            where: { userId: id, familyId: session.familyId, revokedAt: null },
            data: { revokedAt: now, revokedReason: 'operator_revoked' },
          });
        } else if (dto.action === 'suspend') {
          const days = SUSPENSION_DAYS[dto.duration ?? ''];
          const until = days ? new Date(now.getTime() + days * DAY) : null;
          await tx.user.update({
            where: { id },
            data: { status: 'disabled', suspendedUntil: until, suspensionReason: dto.reason },
          });
          // The reason is an internal note and is not emailed.
          if (dto.notify)
            await this.outbox.enqueueEmail(tx, {
              template: 'account_suspended',
              recipientUserId: id,
              variables: { until: until?.toISOString() ?? '' },
              dedupeKey: `account_suspended:${id}:${now.getTime()}`,
              now,
            });
        } else if (dto.action === 'reactivate') {
          await tx.user.update({
            where: { id },
            data: { status: 'active', suspendedUntil: null, suspensionReason: null },
          });
        } else if (dto.requireReset) {
          await tx.user.update({ where: { id }, data: { passwordResetRequiredAt: now } });
        }
        if (dto.action === 'suspend' || dto.action === 'revoke_sessions') {
          await tx.refreshSession.updateMany({
            where: { userId: id, revokedAt: null },
            data: { revokedAt: now },
          });
          await tx.adminSession.updateMany({
            where: { userId: id, revokedAt: null },
            data: { revokedAt: now },
          });
        }
        changed = 1;
      } else if (resource === 'households' && ['suspend', 'reactivate'].includes(dto.action)) {
        const row = await tx.household.findUnique({ where: { id }, select: { closedAt: true } });
        if (!row) throw notFound();
        if (row.closedAt)
          throw conflict('A closed household cannot be reactivated through this console.');
        await tx.household.update({
          where: { id },
          data: {
            suspendedAt: dto.action === 'suspend' ? now : null,
            suspensionReason: dto.action === 'suspend' ? dto.reason : null,
          },
        });
        changed = 1;
      } else if (resource === 'payments' && dto.action === 'retry') {
        if (this.env.BILLING_PROVIDER === 'none')
          throw new ApiError(
            503,
            'billing_unavailable',
            'No reconciliation provider is configured.',
          );
        // The existing worker is the only code allowed to verify evidence and activate access.
        const result = await tx.paymentAttempt.updateMany({
          where: {
            id,
            provider: this.env.BILLING_PROVIDER === 'fake' ? 'fake' : 'mpesa',
            status: { in: ['pending', 'reconciling'] },
            checkoutRequestId: { not: null },
            nextCheckAt: { gt: now },
          },
          data: { nextCheckAt: now },
        });
        if (!result.count) {
          const row = await tx.paymentAttempt.findUnique({
            where: { id },
            select: { status: true, provider: true, checkoutRequestId: true, nextCheckAt: true },
          });
          if (!row) throw notFound();
          if (
            row.provider !== (this.env.BILLING_PROVIDER === 'fake' ? 'fake' : 'mpesa') ||
            !['pending', 'reconciling'].includes(row.status) ||
            !row.checkoutRequestId
          )
            throw conflict('This attempt cannot be reconciled again.');
        }
        changed = 1;
      } else if (resource === 'emails' && dto.action === 'retry') {
        if (this.env.EMAIL_PROVIDER === 'none')
          throw new ApiError(
            503,
            'email_unavailable',
            'Email delivery is disabled. Configure a provider before retrying.',
          );
        const result = await tx.outboxEvent.updateMany({
          where: {
            id,
            status: 'failed',
            lastError: { startsWith: 'send_failed:' },
            type: { startsWith: 'email.', notIn: ['email.otp_code', 'email.member_invited'] },
            recipientUserId: { not: null },
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          },
          data: {
            status: 'pending',
            attempts: 0,
            availableAt: now,
            dispatchedAt: null,
            lastError: null,
          },
        });
        changed = result.count;
      } else if (
        resource === 'privacy' &&
        ['review', 'approve', 'decline', 'complete_external'].includes(dto.action)
      ) {
        const rows = await tx.$queryRaw<
          { status: string }[]
        >`SELECT status FROM data_rights_requests WHERE id=${id}::uuid FOR UPDATE`;
        if (!rows[0]) throw notFound();
        if (rows[0].status !== 'pending') throw conflict('This request is already resolved.');
        if (
          dto.action === 'complete_external' &&
          (!dto.evidenceReference ||
            !(await tx.privacyReview.findFirst({ where: { requestId: id, decision: 'approve' } })))
        )
          throw conflict('Record approval and an external fulfillment reference first.');
        await tx.privacyReview.create({
          data: {
            requestId: id,
            actorUserId: actor.userId,
            decision: dto.action,
            reason: dto.reason,
            evidenceReference: dto.evidenceReference ?? null,
            createdAt: now,
          },
        });
        if (['decline', 'complete_external'].includes(dto.action))
          await tx.dataRightsRequest.update({
            where: { id },
            data: { status: dto.action === 'decline' ? 'declined' : 'completed', resolvedAt: now },
          });
        changed = 1;
      } else if (resource === 'holds' && dto.action === 'release') {
        changed = (
          await tx.retentionHold.updateMany({
            where: { id, releasedAt: null },
            data: { releasedAt: now },
          })
        ).count;
      } else
        throw new ApiError(
          400,
          'unsupported_action',
          'This action is not available for this resource.',
        );
      if (!changed)
        throw conflict('The record changed or is no longer eligible. Refresh and try again.');
      await this.audit.record(
        {
          action: `admin.${resource}.${dto.action}`,
          outcome: 'success',
          actorUserId: actor.userId,
          requestId,
          targetType: resource,
          targetId: id,
          metadata: { reason: dto.reason },
        },
        tx,
      );
    });
    return { status: 'accepted' };
  }

  async createHold(dto: CreateHoldDto, actor: AdminActor, requestId?: string) {
    const now = this.clock.now(),
      expiresAt = dto.expiresAt ? new Date(dto.expiresAt) : null;
    if (expiresAt && (!Number.isFinite(expiresAt.getTime()) || expiresAt <= now))
      throw new ApiError(400, 'validation_failed', 'Hold expiry must be a future UTC timestamp.');
    return this.prisma.db.$transaction(async (tx) => {
      // Serialize with the bounded retention sweep before checking the subject still exists.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(47203420)`;
      const exists =
        dto.subjectType === 'household'
          ? await tx.household.findUnique({ where: { id: dto.subjectId }, select: { id: true } })
          : await tx.providerEvent.findUnique({
              where: { id: dto.subjectId },
              select: { id: true },
            });
      if (!exists) throw notFound();
      const row = await tx.retentionHold.create({
        data: {
          subjectType: dto.subjectType,
          subjectId: dto.subjectId,
          reason: dto.reason,
          expiresAt,
          createdAt: now,
        },
      });
      await this.audit.record(
        {
          action: 'admin.holds.create',
          outcome: 'success',
          actorUserId: actor.userId,
          requestId,
          targetType: 'holds',
          targetId: row.id,
          metadata: { subjectType: dto.subjectType, subjectId: dto.subjectId },
        },
        tx,
      );
      return { id: row.id, status: 'active' };
    });
  }

  async activity(
    userId: string,
    query: { page?: string; limit?: string; kind?: AdminActivityKind },
  ): Promise<AdminActivityPage> {
    const { page, limit } = pageLimit(query.page, query.limit),
      db = this.prisma.db;
    if (!(await db.user.findUnique({ where: { id: userId }, select: { id: true } })))
      throw notFound();
    const where = activityFilter(userId, query.kind);
    const [rows, total] = await Promise.all([
      db.auditEvent.findMany({
        where,
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        select: { id: true, action: true, outcome: true, occurredAt: true, metadata: true },
      }),
      db.auditEvent.count({ where }),
    ]);
    return { items: rows.map(activityEvent), page, limit, total };
  }

  async settings(): Promise<PlatformSettingsView> {
    const row = await this.prisma.db.platformSettings.findUnique({
      where: { id: 1 },
      include: { editor: { select: { fullName: true } } },
    });
    return {
      currency: (row?.currency ?? 'KES') as DisplayCurrency,
      updatedAt: row?.updatedAt.toISOString() ?? new Date(0).toISOString(),
      updatedBy: row?.editor?.fullName ?? null,
    };
  }

  /** Display label only: no stored amount is converted and billing stays in KES. */
  async updateSettings(currency: DisplayCurrency, actor: AdminActor, requestId?: string) {
    const data = { currency, updatedBy: actor.userId, updatedAt: this.clock.now() };
    await this.prisma.db.$transaction(async (tx) => {
      await tx.platformSettings.upsert({
        where: { id: 1 },
        create: { id: 1, ...data },
        update: data,
      });
      await this.audit.record(
        {
          action: 'admin.settings.update',
          outcome: 'success',
          actorUserId: actor.userId,
          requestId,
          targetType: 'settings',
          metadata: { currency },
        },
        tx,
      );
    });
    return this.settings();
  }

  async systemHealth() {
    const now = this.clock.now(),
      ready = await this.health.ready();
    let heartbeat: string | null = null,
      redisAvailable = true;
    try {
      heartbeat = await this.redis.client.get(this.redis.key('worker', 'heartbeat'));
    } catch {
      redisAvailable = false;
    }
    const timestamp = heartbeat ? new Date(heartbeat).getTime() : NaN;
    const [pending, oldest, payments, oldestPayment] = await Promise.all([
      this.prisma.db.outboxEvent.count({ where: { status: 'pending' } }),
      this.prisma.db.outboxEvent.findFirst({
        where: { status: 'pending' },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true },
      }),
      this.prisma.db.paymentAttempt.count({
        where: { status: { in: ['pending', 'reconciling'] } },
      }),
      this.prisma.db.paymentAttempt.findFirst({
        where: { status: { in: ['pending', 'reconciling'] } },
        orderBy: { initiatedAt: 'asc' },
        select: { initiatedAt: true },
      }),
    ]);
    return {
      ...ready,
      observedAt: iso(now),
      worker: {
        status: !redisAvailable
          ? 'unknown'
          : Number.isFinite(timestamp) && now.getTime() - timestamp < 60_000
            ? 'healthy'
            : heartbeat
              ? 'stale'
              : 'unknown',
        lastSeenAt: heartbeat,
      },
      outbox: { pending, oldestAt: oldest ? iso(oldest.createdAt) : null },
      reconciliation: {
        pending: payments,
        oldestAt: oldestPayment ? iso(oldestPayment.initiatedAt) : null,
      },
    };
  }
}
