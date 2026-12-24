import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Env } from '@famfin/config';
import { CLOCK, ENV } from '../config/env.token.js';
import { AuditService } from '../common/audit.service.js';
import type { Clock } from '../common/clock.js';
import { CryptoService } from '../common/crypto.service.js';
import { ApiError } from '../common/errors.js';
import { PrismaService } from '../common/prisma.service.js';
import { RateLimitService } from '../common/rate-limit.service.js';
import { OutboxService } from '../common/outbox.service.js';
import { trialEnd } from '../entitlement/entitlement.js';
import { DEFAULT_CATEGORIES, nameKey } from '../finance/defaults.js';
import type {
  ChangePasswordDto,
  LoginDto,
  ResetPasswordDto,
  SignupDto,
  VerifyOtpDto,
} from './dto.js';
import { OtpService } from './otp.service.js';
import { SessionService } from './session.service.js';
import type { IssuedSession } from './session.service.js';

export interface RequestMeta {
  requestId?: string;
  userAgent?: string;
}

export type LoginResult =
  | { status: 'authenticated'; session: IssuedSession }
  | { status: 'otp_required'; challengeId: string }
  | { status: 'verification_required'; challengeId: string };

@Injectable()
export class AuthService {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CryptoService) private readonly crypto: CryptoService,
    @Inject(OtpService) private readonly otp: OtpService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(OutboxService) private readonly outbox: OutboxService,
  ) {}

  /** Indistinguishable from a real challenge; used wherever existence must not leak. */
  private fakeChallenge(): string {
    return randomUUID();
  }

  private checkPasswordPolicy(password: string, email: string): void {
    if (password.toLowerCase() === email) {
      throw new ApiError(400, 'validation_failed', 'Password must not equal your email.', [
        { field: 'password', message: 'must not equal the email address' },
      ]);
    }
  }

  private assertMaySignIn(user: {
    status: string;
    suspendedUntil: Date | null;
    passwordResetRequiredAt: Date | null;
  }): void {
    if (user.status !== 'active') {
      throw new ApiError(
        403,
        'account_suspended',
        user.suspendedUntil
          ? `This account is suspended until ${user.suspendedUntil.toISOString()}.`
          : 'This account is suspended. Contact support.',
      );
    }
    if (user.passwordResetRequiredAt) {
      throw new ApiError(
        403,
        'password_reset_required',
        'Reset your password to continue. Use "Forgot password?".',
      );
    }
  }

  async signup(dto: SignupDto, meta: RequestMeta): Promise<{ challengeId: string }> {
    this.checkPasswordPolicy(dto.password, dto.email);
    const now = this.clock.now();

    let invitationId: string | null = null;
    if (dto.inviteToken) {
      const inv = await this.prisma.db.invitation.findUnique({
        where: { tokenHash: this.crypto.tokenDigest('invite', dto.inviteToken) },
      });
      if (
        !inv ||
        inv.acceptedAt ||
        inv.revokedAt ||
        inv.expiresAt <= now ||
        inv.email !== dto.email
      ) {
        throw new ApiError(422, 'invalid_invitation', 'This invitation is not valid.');
      }
      invitationId = inv.id;
    } else if (!dto.householdName) {
      throw new ApiError(400, 'validation_failed', 'householdName is required.', [
        { field: 'householdName', message: 'required unless an invitation token is supplied' },
      ]);
    }

    const existing = await this.prisma.db.user.findUnique({ where: { email: dto.email } });
    if (existing) {
      // Never reveal existence. An unverified account just gets a fresh code at its own address.
      if (!existing.emailVerifiedAt && (await this.otp.canSend(existing.email))) {
        const { challengeId } = await this.otp.create(this.prisma.db, {
          userId: existing.id,
          purpose: 'signup',
          destination: existing.email,
        });
        return { challengeId };
      }
      return { challengeId: this.fakeChallenge() };
    }
    if (!(await this.otp.canSend(dto.email))) return { challengeId: this.fakeChallenge() };

    const passwordHash = await this.crypto.hashPassword(dto.password);
    try {
      return await this.prisma.db.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: { email: dto.email, passwordHash, fullName: dto.fullName, createdAt: now },
        });
        let householdId: string | null = null;
        if (!invitationId) {
          // Trial starts at household signup, 30 exact days, no payment method (D02).
          const household = await tx.household.create({
            data: { name: dto.householdName as string, ownerUserId: user.id, createdAt: now },
          });
          householdId = household.id;
          await tx.householdMember.create({
            data: {
              householdId,
              userId: user.id,
              role: 'owner',
              relationship: 'Self',
              joinedAt: now,
            },
          });
          const subscription = await tx.subscription.create({
            data: {
              householdId,
              status: 'trialing',
              trialStartedAt: now,
              trialEndsAt: trialEnd(now, this.env.TRIAL_LENGTH_DAYS),
              createdAt: now,
            },
          });
          await this.outbox.enqueueEmail(tx, {
            template: 'trial_started',
            recipientUserId: user.id,
            householdId,
            variables: { subscriptionId: subscription.id },
            dedupeKey: `trial_started:${subscription.id}:${user.id}`,
            now,
          });
          await tx.category.createMany({
            data: (['expense', 'income'] as const).flatMap((type) =>
              DEFAULT_CATEGORIES[type].map((name) => ({
                householdId: household.id,
                name,
                nameKey: nameKey(name),
                type,
              })),
            ),
          });
        }
        const challenge = await this.otp.create(tx, {
          userId: user.id,
          purpose: 'signup',
          destination: user.email,
        });
        await this.audit.record(
          {
            action: 'auth.signup',
            outcome: 'success',
            actorUserId: user.id,
            householdId,
            targetType: 'user',
            targetId: user.id,
            requestId: meta.requestId,
            metadata: { viaInvitation: invitationId !== null },
          },
          tx,
        );
        return { challengeId: challenge.challengeId };
      });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') return { challengeId: this.fakeChallenge() };
      throw e;
    }
  }

  async verifyOtp(dto: VerifyOtpDto, deviceRaw: string, meta: RequestMeta): Promise<IssuedSession> {
    const verified = await this.otp.verify(dto.challengeId, dto.code, ['signup', 'login']);
    if (!verified) {
      await this.audit.record({
        action: 'auth.otp_verify_failed',
        outcome: 'failure',
        requestId: meta.requestId,
        metadata: {},
      });
      throw new ApiError(422, 'otp_invalid', 'The code is invalid or has expired.');
    }
    const now = this.clock.now();
    const user = await this.prisma.db.user.findUnique({ where: { id: verified.userId } });
    if (!user || user.status !== 'active' || user.passwordResetRequiredAt) {
      throw new ApiError(422, 'otp_invalid', 'The code is invalid or has expired.');
    }
    if (verified.purpose === 'signup') {
      await this.prisma.db.$transaction(async (tx) => {
        const updated = await tx.user.updateMany({
          where: { id: user.id, emailVerifiedAt: null },
          data: { emailVerifiedAt: now },
        });
        if (updated.count)
          await this.outbox.enqueueEmail(tx, {
            template: 'welcome',
            recipientUserId: user.id,
            variables: {},
            dedupeKey: `welcome:${user.id}`,
            now,
          });
      });
      await this.audit.record({
        action: 'auth.email_verified',
        outcome: 'success',
        actorUserId: user.id,
        requestId: meta.requestId,
      });
    }
    // Signup: the verifying browser becomes a known device. Login: the device bound to the challenge.
    const deviceHash = verified.deviceHash ?? this.crypto.tokenDigest('device', deviceRaw);
    await this.registerDevice(user.id, deviceHash);
    await this.audit.record({
      action: 'auth.login_success',
      outcome: 'success',
      actorUserId: user.id,
      requestId: meta.requestId,
      metadata: { method: verified.purpose === 'login' ? 'password+otp' : 'signup_verification' },
    });
    return this.sessions.issue({ userId: user.id, deviceHash, userAgent: meta.userAgent });
  }

  private async registerDevice(userId: string, deviceHash: string): Promise<void> {
    const now = this.clock.now();
    await this.prisma.db.device.upsert({
      where: { userId_deviceHash: { userId, deviceHash } },
      create: { userId, deviceHash, firstSeenAt: now, lastSeenAt: now },
      update: { lastSeenAt: now },
    });
  }

  async resend(challengeId: string): Promise<void> {
    await this.otp.resend(challengeId);
  }

  async login(dto: LoginDto, deviceRaw: string, meta: RequestMeta): Promise<LoginResult> {
    const accountOk = await this.limits.allow(
      'login-account',
      this.crypto.sha256(dto.email),
      this.env.RATE_LIMIT_AUTH_PER_MINUTE * 3,
      900,
    );
    if (!accountOk) throw new ApiError(429, 'rate_limited', 'Too many attempts. Try again later.');

    const user = await this.prisma.db.user.findUnique({ where: { email: dto.email } });
    // Unknown email and wrong password are reported separately (approved 2026-12-24, docs/01).
    // The dummy verification keeps the two paths close in timing.
    const passwordOk = user
      ? await this.crypto.verifyPassword(user.passwordHash, dto.password)
      : (await this.crypto.verifyAgainstDummy(dto.password), false);
    if (!user || !passwordOk) {
      await this.audit.record({
        action: 'auth.login_failed',
        outcome: 'failure',
        actorUserId: user?.id ?? null,
        requestId: meta.requestId,
        metadata: {},
      });
      if (!user)
        throw new ApiError(401, 'email_not_found', 'No account was found with this email.');
      throw new ApiError(401, 'wrong_password', 'The password is incorrect.');
    }
    // Account state is only revealed to someone who knows the password.
    this.assertMaySignIn(user);

    if (!this.env.EMAIL_OTP_REQUIRED) {
      // Codes are switched off. The device is not registered, so it is challenged once they are back on.
      await this.audit.record({
        action: 'auth.login_success',
        outcome: 'success',
        actorUserId: user.id,
        requestId: meta.requestId,
        metadata: { method: 'password_otp_disabled' },
      });
      return {
        status: 'authenticated',
        session: await this.sessions.issue({
          userId: user.id,
          deviceHash: this.crypto.tokenDigest('device', deviceRaw),
          userAgent: meta.userAgent,
        }),
      };
    }

    if (!user.emailVerifiedAt) {
      // Correct password but unverified: no app access; send a fresh signup code (D02).
      if (await this.otp.canSend(user.email)) {
        const { challengeId } = await this.otp.create(this.prisma.db, {
          userId: user.id,
          purpose: 'signup',
          destination: user.email,
        });
        return { status: 'verification_required', challengeId };
      }
      return { status: 'verification_required', challengeId: this.fakeChallenge() };
    }

    const deviceHash = this.crypto.tokenDigest('device', deviceRaw);
    const known = await this.prisma.db.device.findUnique({
      where: { userId_deviceHash: { userId: user.id, deviceHash } },
    });
    if (known) {
      await this.registerDevice(user.id, deviceHash);
      await this.audit.record({
        action: 'auth.login_success',
        outcome: 'success',
        actorUserId: user.id,
        requestId: meta.requestId,
        metadata: { method: 'password' },
      });
      return {
        status: 'authenticated',
        session: await this.sessions.issue({
          userId: user.id,
          deviceHash,
          userAgent: meta.userAgent,
        }),
      };
    }

    // New device: challenge bound to this verified password login (OTP alone never logs in) (D11).
    await this.audit.record({
      action: 'auth.login_step_up_required',
      outcome: 'success',
      actorUserId: user.id,
      requestId: meta.requestId,
      metadata: {},
    });
    if (!(await this.otp.canSend(user.email))) {
      return { status: 'otp_required', challengeId: this.fakeChallenge() };
    }
    const { challengeId } = await this.otp.create(this.prisma.db, {
      userId: user.id,
      purpose: 'login',
      destination: user.email,
      deviceHash,
    });
    return { status: 'otp_required', challengeId };
  }

  async refresh(refreshToken: string | undefined, meta: RequestMeta): Promise<IssuedSession> {
    const issued = refreshToken ? await this.sessions.rotate(refreshToken, meta.requestId) : null;
    if (!issued) throw new ApiError(401, 'invalid_session', 'Please sign in again.');
    return issued;
  }

  async logout(refreshToken: string | undefined, meta: RequestMeta): Promise<void> {
    if (!refreshToken) return;
    const userId = await this.sessions.revokeToken(refreshToken);
    if (userId) {
      await this.audit.record({
        action: 'auth.logout',
        outcome: 'success',
        actorUserId: userId,
        requestId: meta.requestId,
      });
    }
  }

  async forgotPassword(email: string): Promise<{ challengeId: string }> {
    const user = await this.prisma.db.user.findUnique({ where: { email } });
    if (!user || user.status !== 'active' || !user.emailVerifiedAt) {
      return { challengeId: this.fakeChallenge() };
    }
    if (!(await this.otp.canSend(user.email))) return { challengeId: this.fakeChallenge() };
    const { challengeId } = await this.otp.create(this.prisma.db, {
      userId: user.id,
      purpose: 'password_reset',
      destination: user.email,
    });
    return { challengeId };
  }

  /** Lets the reset form confirm the code before asking for a new password. */
  async verifyResetCode(dto: VerifyOtpDto): Promise<void> {
    if (!(await this.otp.check(dto.challengeId, dto.code, ['password_reset'])))
      throw new ApiError(422, 'otp_invalid', 'The code is invalid or has expired.');
  }

  async resetPassword(dto: ResetPasswordDto, meta: RequestMeta): Promise<void> {
    const verified = await this.otp.verify(dto.challengeId, dto.code, ['password_reset']);
    if (!verified) {
      throw new ApiError(422, 'otp_invalid', 'The code is invalid or has expired.');
    }
    const user = await this.prisma.db.user.findUnique({ where: { id: verified.userId } });
    if (!user) throw new ApiError(422, 'otp_invalid', 'The code is invalid or has expired.');
    this.checkPasswordPolicy(dto.newPassword, user.email);
    const passwordHash = await this.crypto.hashPassword(dto.newPassword);
    await this.prisma.db.user.update({
      where: { id: user.id },
      data: { passwordHash, passwordResetRequiredAt: null },
    });
    await this.sessions.revokeAllForUser(user.id, undefined, 'password_reset');
    await this.prisma.db.adminSession.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: this.clock.now() },
    });
    await this.prisma.db.otpCode.updateMany({
      where: { userId: user.id, purpose: 'admin_login', consumedAt: null },
      data: { revokedAt: this.clock.now() },
    });
    await this.audit.record({
      action: 'auth.password_reset',
      outcome: 'success',
      actorUserId: user.id,
      requestId: meta.requestId,
    });
  }

  async changePassword(
    userId: string,
    familyId: string,
    dto: ChangePasswordDto,
    meta: RequestMeta,
  ): Promise<void> {
    const user = await this.prisma.db.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await this.crypto.verifyPassword(user.passwordHash, dto.currentPassword))) {
      await this.audit.record({
        action: 'auth.password_change',
        outcome: 'denied',
        actorUserId: userId,
        requestId: meta.requestId,
      });
      throw new ApiError(403, 'reauth_failed', 'Current password is incorrect.');
    }
    this.checkPasswordPolicy(dto.newPassword, user.email);
    const passwordHash = await this.crypto.hashPassword(dto.newPassword);
    await this.prisma.db.user.update({ where: { id: userId }, data: { passwordHash } });
    await this.sessions.revokeAllForUser(userId, familyId, 'password_change');
    await this.prisma.db.adminSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: this.clock.now() },
    });
    await this.prisma.db.otpCode.updateMany({
      where: { userId, purpose: 'admin_login', consumedAt: null },
      data: { revokedAt: this.clock.now() },
    });
    await this.audit.record({
      action: 'auth.password_change',
      outcome: 'success',
      actorUserId: userId,
      requestId: meta.requestId,
    });
  }
}
