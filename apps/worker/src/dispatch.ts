import { createHmac } from 'node:crypto';
import type { Prisma, PrismaClient } from '@famfin/db';
import {
  maskEmail,
  renderMemberInvited,
  renderNotification,
  renderOtp,
  unseal,
  unsubscribeToken,
} from '@famfin/mail';
import type { MailProvider, RenderedEmail } from '@famfin/mail';
import { nairobiDate } from './notifications.js';

export interface DispatchDeps {
  prisma: PrismaClient;
  provider: MailProvider;
  now: () => Date;
  otpHmacSecret: string;
  appBaseUrl: string;
  from: string;
  unsubscribePepper?: string;
  production?: boolean;
}

export type DispatchOutcome = 'sent' | 'retry' | 'failed' | 'expired' | 'skipped' | 'not_pending';

const MAX_ATTEMPTS = 3;
/** 1 min, 10 min, 1 hour (docs/04). */
const BACKOFF_MS = [60_000, 600_000, 3_600_000];

function otpDigest(secret: string, id: string, purpose: string, destination: string, code: string) {
  return createHmac('sha256', secret)
    .update(`${id}|${purpose}|${destination}|${code}`)
    .digest('hex');
}

type PayloadJson = Record<string, string | number>;

/**
 * Delivers one outbox event. Rechecks, at send time, that the recipient is still authorised and
 * that the secret (OTP code / invitation token) is still valid, so retries never deliver stale
 * codes or invitations to removed people. Secrets are wiped on every terminal outcome.
 */
export async function dispatchOutboxEvent(
  deps: DispatchDeps,
  eventId: string,
): Promise<DispatchOutcome> {
  const { prisma } = deps;
  return prisma.$transaction(
    async (tx): Promise<DispatchOutcome> => {
      // Row lock: two workers can never send the same event.
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM outbox_events
        WHERE id = ${eventId}::uuid AND status = 'pending' AND available_at <= ${deps.now()}
        FOR UPDATE SKIP LOCKED`;
      if (locked.length === 0) return 'not_pending';
      const ev = await tx.outboxEvent.findUniqueOrThrow({ where: { id: eventId } });
      const now = deps.now();
      const payload = ev.payload as PayloadJson;
      let to = String(payload.to ?? '');

      const finish = async (
        status: 'sent' | 'failed' | 'expired',
        log: { status: string; providerMessageId?: string; error?: string },
        outcome: DispatchOutcome,
      ): Promise<DispatchOutcome> => {
        await tx.outboxEvent.update({
          where: { id: ev.id },
          data: {
            status,
            dispatchedAt: now,
            secretPayload: null, // wipe: secrets must not outlive delivery
            attempts: { increment: status === 'sent' || status === 'failed' ? 1 : 0 },
            lastError: log.error ?? null,
          },
        });
        await tx.notificationLog.create({
          data: {
            outboxEventId: ev.id,
            template: ev.type.replace(/^email\./, ''),
            recipientMasked: maskEmail(to),
            status: log.status,
            providerMessageId: log.providerMessageId ?? null,
            error: log.error ?? null,
          },
        });
        return outcome;
      };

      if (ev.expiresAt && ev.expiresAt <= now) {
        return finish('expired', { status: 'skipped', error: 'expired' }, 'expired');
      }
      const needsSecret = ev.type === 'email.otp_code' || ev.type === 'email.member_invited';
      if (needsSecret && !ev.secretPayload) {
        return finish('failed', { status: 'failed', error: 'secret_missing' }, 'failed');
      }
      let secret: Record<string, string> = {};
      try {
        if (ev.secretPayload)
          secret = unseal<Record<string, string>>(deps.otpHmacSecret, ev.secretPayload, ev.id);
      } catch {
        // Poison event (wrong key, tampering, corrupt blob): fail permanently and wipe it so it is
        // never retried forever and cannot starve newer events.
        return finish('failed', { status: 'failed', error: 'unseal_failed' }, 'failed');
      }

      let mail: RenderedEmail;
      if (ev.type === 'email.otp_code') {
        const otp = await tx.otpCode.findUnique({ where: { id: String(payload.otpId) } });
        const user = otp ? await tx.user.findUnique({ where: { id: otp.userId } }) : null;
        const stale =
          !otp ||
          !user ||
          user.status !== 'active' ||
          otp.consumedAt !== null ||
          otp.revokedAt !== null ||
          otp.expiresAt <= now ||
          otp.codeDigest !==
            otpDigest(deps.otpHmacSecret, otp.id, otp.purpose, otp.destination, secret.code ?? '');
        if (stale)
          return finish(
            'expired',
            { status: 'skipped', error: 'superseded_or_invalid' },
            'skipped',
          );
        mail = renderOtp({
          code: secret.code as string,
          purpose: payload.purpose as 'signup' | 'login' | 'password_reset' | 'admin_login',
          expiresInMinutes: Number(payload.expiresInMinutes),
        });
      } else if (ev.type === 'email.member_invited') {
        const inv = await tx.invitation.findUnique({ where: { id: String(payload.invitationId) } });
        const stale =
          !inv || inv.acceptedAt !== null || inv.revokedAt !== null || inv.expiresAt <= now;
        if (stale)
          return finish('expired', { status: 'skipped', error: 'invitation_inactive' }, 'skipped');
        mail = renderMemberInvited({
          inviterName: String(payload.inviterName),
          householdName: String(payload.householdName),
          acceptUrl: `${deps.appBaseUrl}/accept-invite?token=${encodeURIComponent(secret.token ?? '')}`,
          expiresInDays: Number(payload.expiresInDays),
        });
      } else if (ev.type.startsWith('email.') && ev.recipientUserId) {
        const name = ev.type.slice(6);
        if (name === 'product_announcement') {
          // Consent and account status cannot change between this check and provider handoff.
          await tx.$queryRaw`SELECT id FROM users WHERE id=${ev.recipientUserId}::uuid FOR SHARE`;
          await tx.$queryRaw`SELECT user_id FROM notification_preferences WHERE user_id=${ev.recipientUserId}::uuid FOR SHARE`;
        }
        const user = await tx.user.findUnique({
          where: { id: ev.recipientUserId },
          include: { notificationPreferences: true },
        });
        if (user?.status === 'active' && !user.emailVerifiedAt && name === 'trial_started') {
          await tx.outboxEvent.update({
            where: { id: ev.id },
            data: { availableAt: new Date(now.getTime() + 60_000) },
          });
          return 'retry';
        }
        // A suspension notice goes to an account that is, by design, no longer active.
        const expected = name === 'account_suspended' ? 'disabled' : 'active';
        if (!user || user.status !== expected || !user.emailVerifiedAt)
          return finish('expired', { status: 'skipped', error: 'unverified' }, 'skipped');
        to = user.email;
        const h = ev.householdId
          ? await tx.household.findUnique({ where: { id: ev.householdId } })
          : null;
        const member = ev.householdId
          ? await tx.householdMember.findFirst({
              where: { householdId: ev.householdId, userId: user.id, status: 'active' },
            })
          : null;
        if (ev.householdId && (!h || !member))
          return finish('expired', { status: 'skipped', error: 'not_member' }, 'skipped');
        if (
          (name === 'bill_due_reminder' || name === 'budget_threshold_alert') &&
          member?.role !== 'owner' &&
          member?.role !== 'administrator'
        )
          return finish('expired', { status: 'skipped', error: 'not_member' }, 'skipped');
        if (name === 'account_suspended') {
          mail = renderNotification('account_suspended', { until: String(payload.until ?? '') });
        } else if (name === 'bill_due_reminder') {
          if (user.notificationPreferences?.billReminders === false)
            return finish('expired', { status: 'skipped', error: 'preference_off' }, 'skipped');
          const bill = await tx.bill.findFirst({
            where: {
              id: String(payload.billId),
              householdId: ev.householdId!,
              archivedAt: null,
              payments: { none: { reversedAt: null } },
            },
          });
          if (!bill || bill.dueDate.toISOString().slice(0, 10) !== payload.dueDate)
            return finish('expired', { status: 'skipped', error: 'bill_inactive' }, 'skipped');
          const reminderDay = new Date(bill.dueDate);
          if (payload.window === 'three_days') reminderDay.setUTCDate(reminderDay.getUTCDate() - 3);
          if (nairobiDate(now) !== reminderDay.toISOString().slice(0, 10))
            return finish(
              'expired',
              { status: 'skipped', error: 'reminder_window_passed' },
              'skipped',
            );
          mail = renderNotification('bill_due_reminder', {
            name: bill.name,
            date: String(payload.dueDate),
          });
        } else if (name === 'budget_threshold_alert') {
          if (user.notificationPreferences?.budgetAlerts === false)
            return finish('expired', { status: 'skipped', error: 'preference_off' }, 'skipped');
          const budget = await tx.budget.findFirst({
            where: { id: String(payload.budgetId), householdId: ev.householdId! },
            include: { category: true },
          });
          if (!budget || budget.allocated.lte(0))
            return finish('expired', { status: 'skipped', error: 'budget_inactive' }, 'skipped');
          const month = String(payload.month);
          const next = new Date(`${month}T00:00:00.000Z`);
          next.setUTCMonth(next.getUTCMonth() + 1);
          const spent = await tx.transaction.aggregate({
            where: {
              householdId: ev.householdId!,
              categoryId: budget.categoryId,
              type: 'expense',
              deletedAt: null,
              date: { gte: budget.periodMonth, lt: next },
            },
            _sum: { amount: true },
          });
          if (!spent._sum.amount?.mul(100).gte(budget.allocated.mul(Number(payload.threshold))))
            return finish(
              'expired',
              { status: 'skipped', error: 'budget_below_threshold' },
              'skipped',
            );
          mail = renderNotification('budget_threshold_alert', {
            category: budget.category.name,
            threshold: String(payload.threshold),
            month: String(payload.month),
          });
        } else if (name === 'payment_receipt' || name === 'payment_failed') {
          if (h?.ownerUserId !== user.id || member?.role !== 'owner')
            return finish('expired', { status: 'skipped', error: 'not_owner' }, 'skipped');
          const invoice = await tx.invoice.findFirst({
            where: { id: String(payload.invoiceId), householdId: ev.householdId! },
          });
          const failedAttempt =
            name === 'payment_failed' && invoice
              ? await tx.paymentAttempt.findFirst({
                  where: {
                    id: String(payload.attemptId),
                    householdId: ev.householdId!,
                    invoiceId: invoice.id,
                    status: 'failed',
                  },
                })
              : null;
          if (
            !invoice ||
            (name === 'payment_receipt' && invoice.status !== 'paid') ||
            (name === 'payment_failed' && !failedAttempt)
          )
            return finish(
              'expired',
              { status: 'skipped', error: 'invoice_state_changed' },
              'skipped',
            );
          mail = renderNotification(name, { invoiceId: invoice.id });
        } else if (name === 'subscription_renewing_soon' || name === 'subscription_canceled') {
          if (h?.ownerUserId !== user.id || member?.role !== 'owner')
            return finish('expired', { status: 'skipped', error: 'not_owner' }, 'skipped');
          const subscription = await tx.subscription.findFirst({
            where: { id: String(payload.subscriptionId), householdId: ev.householdId! },
          });
          const profile = await tx.billingProfile.findUnique({
            where: { householdId: ev.householdId! },
          });
          if (
            !subscription ||
            (name === 'subscription_renewing_soon' &&
              (!profile?.renewalOptIn ||
                !subscription.currentPeriodEnd ||
                subscription.currentPeriodEnd <= now)) ||
            (name === 'subscription_canceled' && subscription.status !== 'canceled')
          )
            return finish(
              'expired',
              { status: 'skipped', error: 'subscription_state_changed' },
              'skipped',
            );
          mail = renderNotification(name, {
            date: subscription.currentPeriodEnd?.toISOString().slice(0, 10) ?? '',
          });
        } else if (
          name === 'trial_started' ||
          name === 'trial_ending_soon' ||
          name === 'trial_ended'
        ) {
          const subscription = await tx.subscription.findFirst({
            where: { id: String(payload.subscriptionId), householdId: ev.householdId! },
          });
          if (
            !subscription ||
            h?.ownerUserId !== user.id ||
            subscription.status !== 'trialing' ||
            (name === 'trial_ended' && subscription.trialEndsAt > now)
          )
            return finish('expired', { status: 'skipped', error: 'trial_inactive' }, 'skipped');
          mail = renderNotification(name, {
            date: subscription.trialEndsAt.toISOString().slice(0, 10),
          });
        } else if (name === 'support_reply') {
          const ticket = await tx.supportTicket.findUnique({
            where: { id: String(payload.ticketId) },
          });
          const message = ticket
            ? await tx.supportMessage.findFirst({
                where: { id: String(payload.messageId), ticketId: ticket.id },
              })
            : null;
          const founder = payload.audience === 'founder';
          const grant = founder
            ? await tx.platformOwner.findFirst({ where: { userId: user.id, revokedAt: null } })
            : null;
          if (
            !ticket ||
            !message ||
            (founder
              ? !grant || message.authorKind !== 'customer'
              : ticket.userId !== user.id || message.authorKind !== 'founder')
          )
            return finish(
              'expired',
              { status: 'skipped', error: 'support_access_changed' },
              'skipped',
            );
          mail = renderNotification('support_reply', {
            url: `${deps.appBaseUrl}${founder ? '/admin/support' : '/support'}?ticket=${ticket.id}`,
          });
        } else if (name === 'product_announcement') {
          // Shared lock held through provider send: cancellation waits for in-flight sends,
          // then prevents all remaining jobs. No outbox update is needed by cancellation.
          const id = String(payload.campaignId);
          await tx.$queryRaw`SELECT id FROM announcements WHERE id=${id}::uuid FOR SHARE`;
          const campaign = await tx.announcementCampaign.findUnique({
            where: { id },
            include: { announcement: true },
          });
          const recipient = await tx.campaignRecipient.findUnique({
            where: { campaignId_userId: { campaignId: id, userId: user.id } },
          });
          if (
            deps.production ||
            !deps.unsubscribePepper ||
            !recipient ||
            !campaign ||
            campaign.announcement.status !== 'published' ||
            campaign.announcement.startsAt > now ||
            campaign.announcement.expiresAt <= now ||
            user.notificationPreferences?.productUpdates !== true
          )
            return finish(
              'expired',
              { status: 'skipped', error: 'campaign_ineligible' },
              'skipped',
            );
          const token = unsubscribeToken(deps.unsubscribePepper, user.id, id);
          const params = new URLSearchParams({ userId: user.id, campaignId: id, token });
          // Fragment keeps the capability out of HTTP access logs and referrers.
          mail = renderNotification('product_announcement', {
            title: campaign.title,
            body: campaign.body,
            unsubscribeUrl: `${deps.appBaseUrl}/unsubscribe#${params}`,
          });
        } else if (name === 'welcome') {
          mail = renderNotification('welcome', { name: user.fullName });
        } else if (name === 'ownership_transfer_requested') {
          const transfer = await tx.ownershipTransfer.findFirst({
            where: {
              id: String(payload.transferId),
              householdId: ev.householdId!,
              toUserId: user.id,
              status: 'pending',
            },
          });
          if (!transfer)
            return finish(
              'expired',
              { status: 'skipped', error: 'transfer_state_changed' },
              'skipped',
            );
          mail = renderNotification('ownership_transfer_requested', {
            fromName: String(payload.fromName),
            householdName: String(payload.householdName),
          });
        } else if (name === 'ownership_transfer_completed') {
          if (h?.ownerUserId !== user.id)
            return finish('expired', { status: 'skipped', error: 'not_owner' }, 'skipped');
          mail = renderNotification('ownership_transfer_completed', {
            householdName: String(payload.householdName),
            toName: user.fullName,
          });
        } else if (name === 'household_closed') {
          mail = renderNotification('household_closed', {
            householdName: String(payload.householdName),
          });
        } else {
          return finish('failed', { status: 'failed', error: 'unknown_type' }, 'failed');
        }
      } else {
        return finish('failed', { status: 'failed', error: 'unknown_type' }, 'failed');
      }

      try {
        const sent = await deps.provider.send({
          to,
          from: deps.from,
          subject: mail.subject,
          text: mail.text,
        });
        return await finish(
          'sent',
          { status: 'sent', providerMessageId: sent.providerMessageId },
          'sent',
        );
      } catch (e) {
        const attempts = ev.attempts + 1;
        const error = `send_failed:${(e as { code?: string }).code ?? (e as Error).name}`;
        if (attempts >= MAX_ATTEMPTS) {
          return finish('failed', { status: 'failed', error }, 'failed');
        }
        const data: Prisma.OutboxEventUpdateInput = {
          attempts: attempts,
          lastError: error,
          availableAt: new Date(now.getTime() + (BACKOFF_MS[attempts - 1] ?? 3_600_000)),
        };
        await tx.outboxEvent.update({ where: { id: ev.id }, data });
        await tx.notificationLog.create({
          data: {
            outboxEventId: ev.id,
            template: ev.type.replace(/^email\./, ''),
            recipientMasked: maskEmail(to),
            status: 'failed',
            error,
          },
        });
        return 'retry';
      }
    },
    { timeout: 30_000 },
  );
}

/** Ids of events that are due. Used by the poller to enqueue BullMQ jobs (jobId = event id). */
export async function dueEventIds(prisma: PrismaClient, now: Date, limit = 50): Promise<string[]> {
  const otp = await prisma.outboxEvent.findMany({
    where: {
      status: 'pending',
      type: 'email.otp_code',
      availableAt: { lte: now },
      expiresAt: { gt: now },
    },
    orderBy: { createdAt: 'desc' },
    take: Math.min(25, limit),
    select: { id: true },
  });
  const ids = otp.map((r) => r.id);
  // A large older backlog must not indefinitely delay mandatory paid receipts.
  const receipts = await prisma.outboxEvent.findMany({
    where: {
      status: 'pending',
      type: 'email.payment_receipt',
      availableAt: { lte: now },
      id: { notIn: ids },
    },
    orderBy: { availableAt: 'asc' },
    take: Math.min(10, limit - ids.length),
    select: { id: true },
  });
  ids.push(...receipts.map((r) => r.id));
  const rest = await prisma.outboxEvent.findMany({
    where: { status: 'pending', availableAt: { lte: now }, id: { notIn: ids } },
    orderBy: { availableAt: 'asc' },
    take: limit - ids.length,
    select: { id: true },
  });
  return ids.concat(rest.map((r) => r.id));
}
