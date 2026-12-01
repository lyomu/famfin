import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { BILLING_PLANS, createBillingProvider, planFor } from '@famfin/config';
import type { Env } from '@famfin/config';
import { Prisma } from '@famfin/db';
import { CLOCK, ENV } from '../config/env.token.js';
import type { Clock } from '../common/clock.js';
import { ApiError } from '../common/errors.js';
import { PrismaService } from '../common/prisma.service.js';
import { RedisService } from '../common/redis.service.js';
import { IdempotencyService } from '../common/idempotency.service.js';
import { AuditService } from '../common/audit.service.js';
import type { HouseholdContext } from '../common/request.js';
import { EntitlementService } from './entitlement.service.js';

const OWNER_ROLES = ['owner'] as const;
export { OWNER_ROLES };
export function normalizeBillingPhone(raw: string): string {
  const phone = raw.trim().replace(/[\s-]/g, '');
  const normalized = phone.startsWith('0')
    ? `254${phone.slice(1)}`
    : phone.startsWith('+')
      ? phone.slice(1)
      : phone;
  if (!/^254[17][0-9]{8}$/.test(normalized))
    throw new ApiError(400, 'invalid_phone', 'Enter a valid Kenyan mobile number.');
  return normalized;
}
const masked = (phone: string) => `${phone.slice(0, 5)}****${phone.slice(-2)}`;

@Injectable()
export class BillingService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RedisService) private readonly redis: RedisService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(EntitlementService) private readonly entitlement: EntitlementService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  plans() {
    return BILLING_PLANS;
  }
  async status(ctx: HouseholdContext) {
    const [entitlement, profile, pending] = await Promise.all([
      this.entitlement.viewFor(ctx.householdId),
      this.prisma.db.billingProfile.findUnique({ where: { householdId: ctx.householdId } }),
      this.prisma.db.paymentAttempt.findFirst({
        where: {
          householdId: ctx.householdId,
          status: { in: ['initiated', 'pending', 'reconciling'] },
          invoice: { status: 'pending' },
        },
        orderBy: { initiatedAt: 'desc' },
        select: { id: true },
      }),
    ]);
    return {
      role: ctx.role,
      canManageBilling: ctx.role === 'owner',
      entitlement,
      renewalOptIn: profile?.renewalOptIn ?? false,
      billingPhoneMasked: profile?.billingPhone ? masked(profile.billingPhone) : null,
      pendingPaymentId: pending?.id ?? null,
      providerMode:
        this.env.BILLING_PROVIDER === 'daraja-sandbox' ? 'sandbox' : this.env.BILLING_PROVIDER,
    };
  }
  async invoices(ctx: HouseholdContext, page: number, limit: number) {
    const safePage = Math.min(Math.max(page || 1, 1), 10000);
    const safeLimit = Math.min(Math.max(limit || 25, 1), 100);
    const where = { householdId: ctx.householdId };
    const [items, total] = await Promise.all([
      this.prisma.db.invoice.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        include: {
          attempts: {
            orderBy: { initiatedAt: 'desc' },
            select: {
              id: true,
              status: true,
              msisdnMasked: true,
              receiptNumber: true,
              initiatedAt: true,
              completedAt: true,
            },
          },
        },
      }),
      this.prisma.db.invoice.count({ where }),
    ]);
    return {
      items: items.map((i) => ({
        id: i.id,
        planCode: i.planCode,
        amount: i.amount.toFixed(2),
        currency: i.currency,
        status: i.status,
        periodStart: i.periodStart,
        periodEnd: i.periodEnd,
        createdAt: i.createdAt,
        attempts: i.attempts.map((a) => ({
          id: a.id,
          status: a.status,
          msisdnMasked: a.msisdnMasked,
          receiptMasked: a.receiptNumber
            ? `${a.receiptNumber.slice(0, 2)}***${a.receiptNumber.slice(-2)}`
            : null,
          initiatedAt: a.initiatedAt,
          completedAt: a.completedAt,
        })),
      })),
      total,
      page: safePage,
      limit: safeLimit,
    };
  }
  async payment(ctx: HouseholdContext, id: string) {
    const a = await this.prisma.db.paymentAttempt.findFirst({
      where: { id, householdId: ctx.householdId },
      select: {
        id: true,
        invoiceId: true,
        status: true,
        msisdnMasked: true,
        initiatedAt: true,
        completedAt: true,
      },
    });
    if (!a) throw new ApiError(404, 'not_found', 'Payment not found.');
    return a;
  }
  private provider() {
    const provider = createBillingProvider(this.env, this.redis.client);
    if (!provider)
      throw new ApiError(503, 'billing_unavailable', 'Billing provider is not configured.');
    return provider;
  }
  private async initiate(attemptId: string, phone: string, amount: string) {
    const lock = await this.redis.client.set(
      this.redis.key('billing-init', attemptId),
      '1',
      'EX',
      120,
      'NX',
    );
    if (!lock) return;
    try {
      const result = await this.provider().initiateStk({
        attemptId,
        phone,
        amount,
        currency: 'KES',
        now: this.clock.now(),
      });
      await this.prisma.db.paymentAttempt.updateMany({
        where: { id: attemptId, status: 'initiated' },
        data: {
          status: 'pending',
          checkoutRequestId: result.checkoutId,
          merchantRequestId: result.merchantId,
        },
      });
    } catch {
      await this.prisma.db.paymentAttempt.updateMany({
        where: { id: attemptId, status: 'initiated' },
        data: { status: 'reconciling', resultDesc: 'initiation_unconfirmed' },
      });
      throw new ApiError(
        503,
        'payment_initiation_unconfirmed',
        'Payment initiation could not be confirmed. Check billing before retrying.',
      );
    }
  }
  async subscribe(
    ctx: HouseholdContext,
    userId: string,
    planCode: string,
    rawPhone: string,
    key: string,
  ) {
    const plan = planFor(planCode);
    if (!plan) throw new ApiError(400, 'invalid_plan', 'Choose an available plan.');
    const phone = normalizeBillingPhone(rawPhone);
    const provider = this.provider();
    const replay = await this.idempotency.run(
      { householdId: ctx.householdId, userId },
      'billing.subscribe',
      key,
      { planCode, phone },
      async (id) => this.payment(ctx, id),
      async (tx) => {
        const existing = await tx.invoice.findFirst({
          where: { householdId: ctx.householdId, status: 'pending' },
          select: { id: true },
        });
        if (existing) throw new ApiError(409, 'payment_pending', 'A payment is already pending.');
        const sub = await tx.subscription.findUnique({ where: { householdId: ctx.householdId } });
        if (
          sub?.currentPeriodEnd &&
          sub.currentPeriodEnd > this.clock.now() &&
          sub.planCode &&
          sub.planCode !== planCode
        )
          throw new ApiError(
            409,
            'plan_change_unavailable',
            'Plan changes during a paid period are unavailable.',
          );
        const invoice = await tx.invoice.create({
          data: {
            householdId: ctx.householdId,
            planCode: plan.code,
            amount: new Prisma.Decimal(plan.amount),
            currency: plan.currency,
            periodDays: plan.periodDays,
            createdByUserId: userId,
          },
        });
        const attempt = await tx.paymentAttempt.create({
          data: {
            householdId: ctx.householdId,
            invoiceId: invoice.id,
            provider: provider.name,
            msisdnMasked: masked(phone),
          },
        });
        await tx.billingProfile.upsert({
          where: { householdId: ctx.householdId },
          create: { householdId: ctx.householdId, billingPhone: phone },
          update: { billingPhone: phone },
        });
        await this.audit.record(
          {
            action: 'billing.subscribe_requested',
            outcome: 'success',
            actorUserId: userId,
            householdId: ctx.householdId,
            targetType: 'payment_attempt',
            targetId: attempt.id,
          },
          tx,
        );
        return attempt.id;
      },
    );
    if (!replay.replayed) await this.initiate(replay.item.id, phone, plan.amount);
    return this.payment(ctx, replay.item.id);
  }
  async retry(ctx: HouseholdContext, userId: string, key: string) {
    const provider = this.provider();
    const profile = await this.prisma.db.billingProfile.findUnique({
      where: { householdId: ctx.householdId },
    });
    if (!profile?.billingPhone)
      throw new ApiError(409, 'billing_phone_required', 'Save a billing phone first.');
    const replay = await this.idempotency.run(
      { householdId: ctx.householdId, userId },
      'billing.retry',
      key,
      {},
      async (id) => this.payment(ctx, id),
      async (tx) => {
        const invoice = await tx.invoice.findFirst({
          where: { householdId: ctx.householdId, status: 'failed' },
          orderBy: { createdAt: 'desc' },
          include: { attempts: { orderBy: { initiatedAt: 'desc' }, take: 1 } },
        });
        if (!invoice || invoice.attempts[0]?.status === 'reconciling')
          throw new ApiError(409, 'nothing_to_retry', 'No failed payment can be retried.');
        const pending = await tx.invoice.findFirst({
          where: { householdId: ctx.householdId, status: 'pending' },
        });
        if (pending) throw new ApiError(409, 'payment_pending', 'A payment is already pending.');
        await tx.invoice.update({ where: { id: invoice.id }, data: { status: 'pending' } });
        const attempt = await tx.paymentAttempt.create({
          data: {
            householdId: ctx.householdId,
            invoiceId: invoice.id,
            provider: provider.name,
            msisdnMasked: masked(profile.billingPhone!),
          },
        });
        await this.audit.record(
          {
            action: 'billing.retry_requested',
            outcome: 'success',
            actorUserId: userId,
            householdId: ctx.householdId,
            targetType: 'payment_attempt',
            targetId: attempt.id,
          },
          tx,
        );
        return attempt.id;
      },
    );
    if (!replay.replayed) {
      const attempt = await this.prisma.db.paymentAttempt.findUnique({
        where: { id: replay.item.id },
        include: { invoice: true },
      });
      if (attempt)
        await this.initiate(attempt.id, profile.billingPhone, attempt.invoice.amount.toFixed(2));
    }
    return this.payment(ctx, replay.item.id);
  }
  async renewal(ctx: HouseholdContext, userId: string, optIn: boolean, rawPhone?: string) {
    const phone = rawPhone ? normalizeBillingPhone(rawPhone) : undefined;
    const current = await this.prisma.db.billingProfile.findUnique({
      where: { householdId: ctx.householdId },
    });
    if (optIn && !phone && !current?.billingPhone)
      throw new ApiError(
        400,
        'billing_phone_required',
        'A billing phone is required for renewal prompts.',
      );
    await this.prisma.db.$transaction(async (tx) => {
      await tx.billingProfile.upsert({
        where: { householdId: ctx.householdId },
        create: {
          householdId: ctx.householdId,
          billingPhone: phone ?? null,
          renewalOptIn: optIn,
          renewalOptInAt: optIn ? this.clock.now() : null,
        },
        update: {
          ...(phone ? { billingPhone: phone } : {}),
          renewalOptIn: optIn,
          renewalOptInAt: optIn ? this.clock.now() : null,
        },
      });
      await this.audit.record(
        {
          action: 'billing.renewal_consent_changed',
          outcome: 'success',
          actorUserId: userId,
          householdId: ctx.householdId,
          metadata: { optIn },
        },
        tx,
      );
    });
    return this.status(ctx);
  }
  async cancel(ctx: HouseholdContext, userId: string, cancelAtPeriodEnd: boolean, key: string) {
    const result = await this.idempotency.run(
      { householdId: ctx.householdId, userId },
      'billing.cancel',
      key,
      { cancelAtPeriodEnd },
      async () => this.status(ctx),
      async (tx) => {
        const sub = await tx.subscription.findUnique({ where: { householdId: ctx.householdId } });
        if (!sub?.currentPeriodEnd || sub.currentPeriodEnd <= this.clock.now())
          throw new ApiError(409, 'no_paid_period', 'There is no current paid period to change.');
        await tx.subscription.update({
          where: { id: sub.id },
          data: { cancelAtPeriodEnd, version: { increment: 1 } },
        });
        await this.audit.record(
          {
            action: cancelAtPeriodEnd ? 'billing.cancel_scheduled' : 'billing.cancel_cleared',
            outcome: 'success',
            actorUserId: userId,
            householdId: ctx.householdId,
            targetType: 'subscription',
            targetId: sub.id,
          },
          tx,
        );
        return sub.id;
      },
    );
    return result.item;
  }
  async captureCallback(body: unknown) {
    const value = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
    const stk = (
      value.Body && typeof value.Body === 'object'
        ? (value.Body as Record<string, unknown>).stkCallback
        : undefined
    ) as Record<string, unknown> | undefined;
    const checkoutId =
      typeof stk?.CheckoutRequestID === 'string' && stk.CheckoutRequestID.length <= 128
        ? stk.CheckoutRequestID
        : null;
    const merchantId =
      typeof stk?.MerchantRequestID === 'string' && stk.MerchantRequestID.length <= 128
        ? stk.MerchantRequestID
        : null;
    const resultCode =
      typeof stk?.ResultCode === 'number' || typeof stk?.ResultCode === 'string'
        ? String(stk.ResultCode).slice(0, 16)
        : null;
    const redacted = { checkoutId, merchantId, resultCode };
    const hash = createHash('sha256').update(JSON.stringify(redacted)).digest('hex');
    await this.prisma.db.providerEvent.createMany({
      data: [
        {
          provider: 'mpesa',
          checkoutRequestId: checkoutId,
          dedupeHash: hash,
          payload: redacted,
          outcome: checkoutId ? null : 'rejected',
        },
      ],
      skipDuplicates: true,
    });
    return { accepted: true };
  }
}
