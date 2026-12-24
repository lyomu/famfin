import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { OtpPurpose } from '@famfin/db';
import type { Env } from '@famfin/config';
import { CLOCK, ENV } from '../config/env.token.js';
import type { Db } from '../common/audit.service.js';
import type { Clock } from '../common/clock.js';
import { CryptoService } from '../common/crypto.service.js';
import { OutboxService } from '../common/outbox.service.js';
import { PrismaService } from '../common/prisma.service.js';
import { RateLimitService } from '../common/rate-limit.service.js';

export const OTP_MAX_ATTEMPTS = 5;
/** 10 minutes for signup/login, 15 for password reset (docs/04). */
export const OTP_TTL_MINUTES: Record<OtpPurpose, number> = {
  admin_login: 10,
  signup: 10,
  login: 10,
  password_reset: 15,
};

export interface VerifiedOtp {
  userId: string;
  purpose: OtpPurpose;
  destination: string;
  deviceHash: string | null;
}

@Injectable()
export class OtpService {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CryptoService) private readonly crypto: CryptoService,
    @Inject(OutboxService) private readonly outbox: OutboxService,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * Send budget per destination: one per cooldown window and at most N per hour.
   * Returns false when the send must be silently skipped (responses stay generic).
   */
  async canSend(destination: string): Promise<boolean> {
    const id = this.crypto.sha256(destination);
    if (!(await this.limits.cooldown('otp-send', id, this.env.OTP_RESEND_COOLDOWN_SECONDS))) {
      return false;
    }
    return this.limits.allow('otp-hour', id, this.env.OTP_MAX_SENDS_PER_HOUR, 3600);
  }

  /** Creates a challenge (invalidating any previous live code for the user+purpose) + sealed email. */
  async create(
    db: Db,
    input: { userId: string; purpose: OtpPurpose; destination: string; deviceHash?: string | null },
  ): Promise<{ challengeId: string; expiresAt: Date }> {
    const now = this.clock.now();
    await db.otpCode.updateMany({
      where: { userId: input.userId, purpose: input.purpose, consumedAt: null, revokedAt: null },
      data: { revokedAt: now },
    });
    const challengeId = randomUUID();
    const code = this.crypto.randomOtp();
    const expiresAt = new Date(now.getTime() + OTP_TTL_MINUTES[input.purpose] * 60_000);
    await db.otpCode.create({
      data: {
        id: challengeId,
        userId: input.userId,
        purpose: input.purpose,
        destination: input.destination,
        codeDigest: this.crypto.otpDigest(challengeId, input.purpose, input.destination, code),
        deviceHash: input.deviceHash ?? null,
        expiresAt,
        createdAt: now,
      },
    });
    await this.enqueue(db, challengeId, input, code, expiresAt, `otp:${challengeId}:0`);
    return { challengeId, expiresAt };
  }

  /**
   * Resend: new code on the SAME challenge (the previous code stops working because the digest
   * is replaced). Unknown/finished challenges are ignored by the caller's generic 202.
   */
  async resend(challengeId: string): Promise<boolean> {
    const now = this.clock.now();
    const row = await this.prisma.db.otpCode.findUnique({ where: { id: challengeId } });
    if (!row || row.consumedAt || row.revokedAt) return false;
    // Challenges older than 24h are not resendable.
    if (now.getTime() - row.createdAt.getTime() > 24 * 3600_000) return false;
    if (!(await this.canSend(row.destination))) return false;
    const code = this.crypto.randomOtp();
    const expiresAt = new Date(now.getTime() + OTP_TTL_MINUTES[row.purpose] * 60_000);
    await this.prisma.db.$transaction(async (tx) => {
      await tx.otpCode.update({
        where: { id: row.id },
        data: {
          codeDigest: this.crypto.otpDigest(row.id, row.purpose, row.destination, code),
          expiresAt,
          attempts: 0,
        },
      });
      await this.enqueue(
        tx,
        row.id,
        { userId: row.userId, purpose: row.purpose, destination: row.destination },
        code,
        expiresAt,
        `otp:${row.id}:${now.getTime()}`,
      );
    });
    return true;
  }

  private async enqueue(
    db: Db,
    otpId: string,
    input: { userId: string; purpose: OtpPurpose; destination: string },
    code: string,
    expiresAt: Date,
    dedupeKey: string,
  ): Promise<void> {
    await this.outbox.enqueueEmail(db, {
      template: 'otp_code',
      to: input.destination,
      recipientUserId: input.userId,
      variables: {
        otpId,
        purpose: input.purpose,
        expiresInMinutes: OTP_TTL_MINUTES[input.purpose],
      },
      secret: { code },
      expiresAt,
      dedupeKey,
      now: this.clock.now(),
    });
  }

  /**
   * Counts one attempt and compares the code. Every wrong guess consumes an attempt (max 5, then
   * the code is dead). All failures are indistinguishable to the caller.
   */
  private async attempt(
    challengeId: string,
    code: string,
    purposes: OtpPurpose[],
  ): Promise<VerifiedOtp | null> {
    const now = this.clock.now();
    const rows = await this.prisma.db.$queryRaw<
      {
        code_digest: string;
        user_id: string;
        purpose: OtpPurpose;
        destination: string;
        device_hash: string | null;
        attempts: number;
      }[]
    >`UPDATE otp_codes SET attempts = attempts + 1
      WHERE id = ${challengeId}::uuid AND consumed_at IS NULL AND revoked_at IS NULL
        AND expires_at > ${now} AND attempts < ${OTP_MAX_ATTEMPTS}
      RETURNING code_digest, user_id, purpose::text AS purpose, destination, device_hash, attempts`;
    const row = rows[0];
    if (!row || !purposes.includes(row.purpose)) return null;

    const expected = this.crypto.otpDigest(challengeId, row.purpose, row.destination, code);
    if (!this.crypto.safeEqual(expected, row.code_digest)) {
      if (row.attempts >= OTP_MAX_ATTEMPTS) {
        await this.prisma.db.otpCode.updateMany({
          where: { id: challengeId, consumedAt: null },
          data: { revokedAt: now },
        });
      }
      return null;
    }
    return {
      userId: row.user_id,
      purpose: row.purpose,
      destination: row.destination,
      deviceHash: row.device_hash,
    };
  }

  /** A correct code is consumed with a conditional update so concurrent/replayed use fails. */
  async verify(
    challengeId: string,
    code: string,
    purposes: OtpPurpose[],
  ): Promise<VerifiedOtp | null> {
    const match = await this.attempt(challengeId, code, purposes);
    if (!match) return null;
    const consumed = await this.prisma.db.otpCode.updateMany({
      where: { id: challengeId, consumedAt: null, revokedAt: null },
      data: { consumedAt: this.clock.now() },
    });
    return consumed.count === 1 ? match : null;
  }

  /** Checks a code without using it up: a correct guess gives its attempt back. */
  async check(challengeId: string, code: string, purposes: OtpPurpose[]): Promise<boolean> {
    if (!(await this.attempt(challengeId, code, purposes))) return false;
    await this.prisma.db.otpCode.updateMany({
      where: { id: challengeId, consumedAt: null, revokedAt: null, attempts: { gt: 0 } },
      data: { attempts: { decrement: 1 } },
    });
    return true;
  }
}
