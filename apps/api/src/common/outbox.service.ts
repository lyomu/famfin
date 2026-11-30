import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Env } from '@famfin/config';
import { seal } from '@famfin/mail';
import type { TemplateName } from '@famfin/mail';
import { ENV } from '../config/env.token.js';
import type { Db } from './audit.service.js';

export interface EmailOutboxInput {
  template: TemplateName;
  to?: string;
  recipientUserId?: string | null;
  householdId?: string | null;
  /** Non-secret variables (stored readable). */
  variables: Record<string, string | number>;
  /** Secret variables (OTP code, invitation token): sealed with AES-256-GCM, wiped after dispatch. */
  secret?: Record<string, string>;
  expiresAt?: Date;
  dedupeKey: string;
  now: Date;
}

@Injectable()
export class OutboxService {
  constructor(@Inject(ENV) private readonly env: Env) {}

  /** Created inside the caller's DB transaction (transactional outbox). */
  async enqueueEmail(db: Db, input: EmailOutboxInput): Promise<string> {
    const id = randomUUID();
    await db.outboxEvent.create({
      data: {
        id,
        type: `email.${input.template}`,
        recipientUserId: input.recipientUserId ?? null,
        householdId: input.householdId ?? null,
        payload: { ...(input.to ? { to: input.to } : {}), ...input.variables },
        secretPayload: input.secret
          ? new Uint8Array(seal(this.env.OTP_HMAC_SECRET, input.secret, id))
          : null,
        availableAt: input.now,
        expiresAt: input.expiresAt ?? null,
        dedupeKey: input.dedupeKey,
      },
    });
    if (input.template !== 'otp_code' && input.template !== 'member_invited')
      await db.notificationLog.create({
        data: {
          outboxEventId: id,
          template: input.template,
          recipientMasked: '[queued]',
          status: 'queued',
        },
      });
    return id;
  }
}
