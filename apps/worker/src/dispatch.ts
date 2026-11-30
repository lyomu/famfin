import { createHmac } from 'node:crypto';
import type { Prisma, PrismaClient } from '@famfin/db';
import { maskEmail, renderMemberInvited, renderOtp, unseal } from '@famfin/mail';
import type { MailProvider, RenderedEmail } from '@famfin/mail';

export interface DispatchDeps {
  prisma: PrismaClient;
  provider: MailProvider;
  now: () => Date;
  otpHmacSecret: string;
  appBaseUrl: string;
  from: string;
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
      const to = String(payload.to ?? '');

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
      if (!ev.secretPayload) {
        return finish('failed', { status: 'failed', error: 'secret_missing' }, 'failed');
      }
      let secret: Record<string, string>;
      try {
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
          purpose: payload.purpose as 'signup' | 'login' | 'password_reset',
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
  const rows = await prisma.outboxEvent.findMany({
    where: { status: 'pending', availableAt: { lte: now } },
    orderBy: { availableAt: 'asc' },
    take: limit,
    select: { id: true },
  });
  return rows.map((r) => r.id);
}
