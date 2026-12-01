import { randomUUID } from 'node:crypto';
import { createBillingProvider, planFor } from '@famfin/config';
import type { BillingEvidence, Env } from '@famfin/config';
import { Prisma } from '@famfin/db';
import type { PrismaClient } from '@famfin/db';
import type { Redis } from 'ioredis';
import type { WorkerClock } from './notifications.js';

const LIMIT = 100;
const DAY = 86400000;
type Deps = { prisma: PrismaClient; redis: Redis; env: Env; clock: WorkerClock };

async function mail(
  tx: Prisma.TransactionClient,
  type: string,
  householdId: string,
  ownerId: string,
  payload: Record<string, string>,
  key: string,
  now: Date,
) {
  const id = randomUUID();
  const inserted = await tx.outboxEvent.createMany({
    data: [
      {
        id,
        type: `email.${type}`,
        householdId,
        recipientUserId: ownerId,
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
}

async function applyEvidence(
  deps: Deps,
  attemptId: string,
  evidence: BillingEvidence,
): Promise<string> {
  const now = deps.clock.now();
  return deps.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM payment_attempts WHERE id = ${attemptId}::uuid FOR UPDATE`;
    const attempt = await tx.paymentAttempt.findUnique({
      where: { id: attemptId },
      include: { invoice: true, household: true },
    });
    if (!attempt) return 'unknown';
    const invoice = attempt.invoice;
    if (
      attempt.status === 'succeeded' ||
      invoice.status === 'paid' ||
      attempt.status === 'failed'
    ) {
      const lateSuccess =
        attempt.status === 'failed' && evidence.state === 'succeeded' && invoice.status !== 'paid';
      await tx.auditEvent.create({
        data: {
          action: lateSuccess
            ? 'billing.late_success_reconciliation'
            : 'billing.duplicate_provider_result',
          outcome: lateSuccess ? 'failure' : 'success',
          householdId: attempt.householdId,
          targetType: 'payment_attempt',
          targetId: attempt.id,
          metadata: {},
        },
      });
      return lateSuccess ? 'reconciling' : 'duplicate';
    }
    if (
      !attempt.checkoutRequestId ||
      evidence.checkoutId !== attempt.checkoutRequestId ||
      evidence.merchantId !== attempt.merchantRequestId ||
      evidence.amount !== invoice.amount.toFixed(2) ||
      evidence.currency !== invoice.currency
    ) {
      await tx.paymentAttempt.update({
        where: { id: attempt.id },
        data: { status: 'reconciling', resultDesc: 'verification_mismatch' },
      });
      await tx.auditEvent.create({
        data: {
          action: 'billing.verification_mismatch',
          outcome: 'failure',
          householdId: attempt.householdId,
          targetType: 'payment_attempt',
          targetId: attempt.id,
          metadata: {},
        },
      });
      return 'mismatch';
    }
    if (evidence.state === 'pending' || evidence.state === 'reconciling') {
      await tx.paymentAttempt.update({
        where: { id: attempt.id },
        data: { status: 'reconciling' },
      });
      return 'reconciling';
    }
    if (evidence.state === 'failed') {
      await tx.paymentAttempt.update({
        where: { id: attempt.id },
        data: { status: 'failed', completedAt: now, resultCode: evidence.resultCode },
      });
      await tx.invoice.update({ where: { id: invoice.id }, data: { status: 'failed' } });
      await tx.auditEvent.create({
        data: {
          action: 'billing.payment_failed',
          outcome: 'failure',
          householdId: attempt.householdId,
          targetType: 'payment_attempt',
          targetId: attempt.id,
          metadata: {},
        },
      });
      await mail(
        tx,
        'payment_failed',
        attempt.householdId,
        attempt.household.ownerUserId,
        { invoiceId: invoice.id, attemptId: attempt.id },
        `payment_failed:${attempt.id}`,
        now,
      );
      return 'failed';
    }
    if (!evidence.receipt) {
      await tx.paymentAttempt.update({
        where: { id: attempt.id },
        data: { status: 'reconciling', resultDesc: 'receipt_unconfirmed' },
      });
      return 'reconciling';
    }
    await tx.$queryRaw`SELECT id FROM subscriptions WHERE household_id = ${attempt.householdId}::uuid FOR UPDATE`;
    const sub = await tx.subscription.findUnique({ where: { householdId: attempt.householdId } });
    if (!sub || invoice.status !== 'pending') {
      await tx.auditEvent.create({
        data: {
          action: 'billing.unapplied_success',
          outcome: 'failure',
          householdId: attempt.householdId,
          targetType: 'payment_attempt',
          targetId: attempt.id,
          metadata: {},
        },
      });
      return 'reconciling';
    }
    const periodStart =
      sub.currentPeriodEnd && sub.currentPeriodEnd > now ? sub.currentPeriodEnd : now;
    const periodEnd = new Date(periodStart.getTime() + invoice.periodDays * DAY);
    await tx.paymentAttempt.update({
      where: { id: attempt.id },
      data: {
        status: 'succeeded',
        receiptNumber: evidence.receipt,
        resultCode: evidence.resultCode,
        completedAt: now,
      },
    });
    await tx.invoice.update({
      where: { id: invoice.id },
      data: { status: 'paid', periodStart, periodEnd },
    });
    await tx.subscription.update({
      where: { id: sub.id },
      data: {
        status: 'active',
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        graceEndsAt: new Date(periodEnd.getTime() + 3 * DAY),
        planCode: invoice.planCode,
        cancelAtPeriodEnd: false,
        version: { increment: 1 },
      },
    });
    await tx.auditEvent.create({
      data: {
        action: 'billing.payment_verified',
        outcome: 'success',
        householdId: attempt.householdId,
        targetType: 'invoice',
        targetId: invoice.id,
        metadata: {},
      },
    });
    await mail(
      tx,
      'payment_receipt',
      attempt.householdId,
      attempt.household.ownerUserId,
      { invoiceId: invoice.id },
      `payment_receipt:${invoice.id}`,
      now,
    );
    return 'applied';
  });
}

export async function reconcileBilling(deps: Deps): Promise<number> {
  const provider = createBillingProvider(deps.env, deps.redis);
  if (!provider) return 0;
  const now = deps.clock.now();
  const attempts = await deps.prisma.paymentAttempt.findMany({
    where: {
      provider: provider.name,
      status: { in: ['pending', 'reconciling'] },
      checkoutRequestId: { not: null },
      initiatedAt: { lte: new Date(now.getTime() - 30000) },
      nextCheckAt: { lte: now },
    },
    orderBy: [{ nextCheckAt: 'asc' }, { id: 'asc' }],
    take: LIMIT,
    select: { id: true, checkoutRequestId: true },
  });
  for (const attempt of attempts) {
    await deps.prisma.paymentAttempt.updateMany({
      where: { id: attempt.id, status: { in: ['pending', 'reconciling'] } },
      data: { nextCheckAt: new Date(now.getTime() + 30000) },
    });
    try {
      await applyEvidence(
        deps,
        attempt.id,
        await provider.queryStk(attempt.checkoutRequestId!, now),
      );
    } catch {
      /* Retry at the next scheduler pass; never assume success. */
    }
  }
  const events = await deps.prisma.providerEvent.findMany({
    where: { provider: provider.name, processedAt: null, outcome: null },
    orderBy: { receivedAt: 'asc' },
    take: LIMIT,
  });
  for (const event of events) {
    let outcome = 'unknown';
    const attempt = event.checkoutRequestId
      ? await deps.prisma.paymentAttempt.findUnique({
          where: {
            provider_checkoutRequestId: {
              provider: event.provider,
              checkoutRequestId: event.checkoutRequestId,
            },
          },
          select: { id: true },
        })
      : null;
    if (attempt && event.checkoutRequestId) {
      try {
        outcome = await applyEvidence(
          deps,
          attempt.id,
          await provider.queryStk(event.checkoutRequestId, now),
        );
      } catch {
        outcome = 'reconciling';
      }
    }
    if (!attempt)
      await deps.prisma.auditEvent.create({
        data: {
          action: 'billing.unknown_provider_event',
          outcome: 'failure',
          targetType: 'provider_event',
          targetId: event.id,
          metadata: {},
        },
      });
    await deps.prisma.providerEvent.updateMany({
      where: { id: event.id, processedAt: null },
      data: { outcome: outcome === 'failed' ? 'rejected' : outcome, processedAt: now },
    });
  }
  return attempts.length + events.length;
}

export async function sweepBilling(deps: Deps): Promise<number> {
  const now = deps.clock.now();
  const provider = createBillingProvider(deps.env, deps.redis);
  let cursor: string | undefined;
  let count = 0;
  for (;;) {
    const subs = await deps.prisma.subscription.findMany({
      where: { status: { in: ['active', 'past_due'] }, currentPeriodEnd: { not: null } },
      orderBy: { id: 'asc' },
      take: LIMIT,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      include: { household: true },
    });
    for (const sub of subs) {
      const end = sub.currentPeriodEnd!;
      const profile = await deps.prisma.billingProfile.findUnique({
        where: { householdId: sub.householdId },
      });
      const owner = await deps.prisma.householdMember.findFirst({
        where: {
          householdId: sub.householdId,
          userId: sub.household.ownerUserId,
          role: 'owner',
          status: 'active',
        },
        select: { id: true },
      });
      if (
        profile?.renewalOptIn &&
        owner &&
        end.getTime() - now.getTime() > 0 &&
        end.getTime() - now.getTime() <= 3 * DAY
      ) {
        await deps.prisma.$transaction(async (tx) =>
          mail(
            tx,
            'subscription_renewing_soon',
            sub.householdId,
            sub.household.ownerUserId,
            { subscriptionId: sub.id },
            `subscription_renewing_soon:${sub.id}:${end.toISOString()}`,
            now,
          ),
        );
      }
      if (end <= now && sub.cancelAtPeriodEnd) {
        await deps.prisma.$transaction(async (tx) => {
          const changed = await tx.subscription.updateMany({
            where: {
              id: sub.id,
              status: { in: ['active', 'past_due'] },
              cancelAtPeriodEnd: true,
              currentPeriodEnd: { lte: now },
            },
            data: { status: 'canceled', version: { increment: 1 } },
          });
          if (changed.count) {
            await tx.auditEvent.create({
              data: {
                action: 'billing.subscription_canceled',
                outcome: 'success',
                householdId: sub.householdId,
                targetType: 'subscription',
                targetId: sub.id,
                metadata: {},
              },
            });
            await mail(
              tx,
              'subscription_canceled',
              sub.householdId,
              sub.household.ownerUserId,
              { subscriptionId: sub.id },
              `subscription_canceled:${sub.id}:${end.toISOString()}`,
              now,
            );
          }
        });
        count++;
        continue;
      }
      if (end <= now && sub.status === 'active')
        await deps.prisma.subscription.updateMany({
          where: { id: sub.id, status: 'active', currentPeriodEnd: { lte: now } },
          data: { status: 'past_due', version: { increment: 1 } },
        });
      if (end.getTime() + 3 * DAY <= now.getTime() && sub.status === 'past_due')
        await deps.prisma.subscription.updateMany({
          where: { id: sub.id, status: 'past_due' },
          data: { status: 'expired', version: { increment: 1 } },
        });
      if (
        !provider ||
        !profile?.renewalOptIn ||
        !profile.billingPhone ||
        !owner ||
        end > now ||
        now.getTime() - end.getTime() > DAY ||
        !sub.planCode
      )
        continue;
      const plan = planFor(sub.planCode);
      if (!plan) continue;
      const existing = await deps.prisma.invoice.findFirst({
        where: {
          householdId: sub.householdId,
          OR: [{ status: 'pending' }, { createdAt: { gte: end } }],
        },
      });
      if (existing) continue;
      try {
        const attempt = await deps.prisma.$transaction(async (tx) => {
          const invoice = await tx.invoice.create({
            data: {
              householdId: sub.householdId,
              planCode: plan.code,
              amount: new Prisma.Decimal(plan.amount),
              currency: plan.currency,
              periodDays: plan.periodDays,
              createdByUserId: sub.household.ownerUserId,
            },
          });
          return tx.paymentAttempt.create({
            data: {
              householdId: sub.householdId,
              invoiceId: invoice.id,
              provider: provider.name,
              msisdnMasked: `${profile.billingPhone!.slice(0, 5)}****${profile.billingPhone!.slice(-2)}`,
            },
          });
        });
        const initiated = await provider.initiateStk({
          attemptId: attempt.id,
          phone: profile.billingPhone,
          amount: plan.amount,
          currency: 'KES',
          now,
        });
        await deps.prisma.paymentAttempt.updateMany({
          where: { id: attempt.id, status: 'initiated' },
          data: {
            status: 'pending',
            checkoutRequestId: initiated.checkoutId,
            merchantRequestId: initiated.merchantId,
          },
        });
        count++;
      } catch {
        /* A pending invoice blocks duplicate prompts; manual reconciliation is required. */
      }
    }
    if (subs.length < LIMIT) break;
    cursor = subs.at(-1)!.id;
  }
  return count;
}
