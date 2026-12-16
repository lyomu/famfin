import { Inject, Injectable } from '@nestjs/common';
import { SignJWT, jwtVerify } from 'jose';
import type { Env } from '@famfin/config';
import { CLOCK, ENV } from '../config/env.token.js';
import type { Clock } from '../common/clock.js';
import { PrismaService } from '../common/prisma.service.js';
import { CryptoService } from '../common/crypto.service.js';
import { RateLimitService } from '../common/rate-limit.service.js';
import { AuditService } from '../common/audit.service.js';
import { ApiError } from '../common/errors.js';
import { OtpService } from '../auth/otp.service.js';

export const PLATFORM_ADMIN = 'famfin:platform-admin';
export const ADMIN_COOKIE = 'famfin_admin_rt';
export const ADMIN_COOKIE_PATH = '/api/v1/admin/auth';
export type AdminActor = { userId: string; sessionId: string; reauthenticatedAt: Date };
const IDLE_MS = 30 * 60_000;
const ABSOLUTE_MS = 8 * 60 * 60_000;

@Injectable()
export class AdminAuthService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CryptoService) private readonly crypto: CryptoService,
    @Inject(OtpService) private readonly otp: OtpService,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private async owner(userId: string) {
    return this.prisma.db.platformOwner.findFirst({
      where: {
        userId,
        revokedAt: null,
        user: { status: 'active', emailVerifiedAt: { not: null } },
      },
      select: { user: { select: { id: true, email: true, fullName: true, passwordHash: true } } },
    });
  }

  async login(email: string, password: string, requestId?: string) {
    if (!(await this.limits.allow('admin-login', this.crypto.sha256(email), 5, 900)))
      throw new ApiError(429, 'rate_limited', 'Too many attempts. Try again in 15 minutes.');
    const grant = await this.prisma.db.platformOwner.findFirst({
      where: { revokedAt: null, user: { email, status: 'active', emailVerifiedAt: { not: null } } },
      select: { user: { select: { id: true, email: true, passwordHash: true } } },
    });
    const valid = grant
      ? await this.crypto.verifyPassword(grant.user.passwordHash, password)
      : (await this.crypto.verifyAgainstDummy(password), false);
    if (!valid || !grant) {
      await this.audit.record({ action: 'admin.login', outcome: 'failure', requestId });
      throw new ApiError(401, 'invalid_credentials', 'Email or password is incorrect.');
    }
    if (!this.env.ADMIN_OTP_REQUIRED) return this.start(grant.user.id, 'password', requestId);
    if (!(await this.otp.canSend(email)))
      throw new ApiError(
        429,
        'code_cooldown',
        'Please wait before requesting another verification code.',
      );
    const challenge = await this.otp.create(this.prisma.db, {
      userId: grant.user.id,
      destination: email,
      purpose: 'admin_login',
    });
    return { challengeId: challenge.challengeId };
  }

  async resend(challengeId: string) {
    const otp = await this.prisma.db.otpCode.findUnique({ where: { id: challengeId } });
    if (otp?.purpose === 'admin_login' && (await this.owner(otp.userId)))
      await this.otp.resend(challengeId);
    return { status: 'accepted' };
  }

  async verify(challengeId: string, code: string, requestId?: string) {
    const verified = await this.otp.verify(challengeId, code, ['admin_login']);
    const grant = verified && (await this.owner(verified.userId));
    if (!verified || !grant) {
      await this.audit.record({ action: 'admin.otp_verify', outcome: 'failure', requestId });
      throw new ApiError(422, 'otp_invalid', 'Code is invalid or expired.');
    }
    return this.start(verified.userId, 'password+otp', requestId);
  }

  private async start(userId: string, method: string, requestId?: string) {
    const now = this.clock.now(),
      refreshToken = this.crypto.randomToken();
    const session = await this.prisma.db.$transaction(async (tx) => {
      const row = await tx.adminSession.create({
        data: {
          userId,
          createdAt: now,
          lastSeenAt: now,
          reauthenticatedAt: now,
          expiresAt: new Date(now.getTime() + ABSOLUTE_MS),
          refreshTokens: {
            create: { digest: this.crypto.tokenDigest('admin-refresh', refreshToken) },
          },
        },
      });
      await this.audit.record(
        {
          action: 'admin.login',
          outcome: 'success',
          actorUserId: userId,
          requestId,
          metadata: { method },
        },
        tx,
      );
      return row;
    });
    return {
      accessToken: await this.sign(session.userId, session.id),
      refreshToken,
      expiresAt: session.expiresAt,
    };
  }

  private sign(userId: string, sessionId: string) {
    const now = Math.floor(this.clock.now().getTime() / 1000);
    return new SignJWT({ sid: sessionId })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(userId)
      .setIssuer('famfin-api')
      .setAudience('famfin-admin')
      .setIssuedAt(now)
      .setExpirationTime(now + 900)
      .sign(new TextEncoder().encode(this.env.JWT_ACCESS_SECRET));
  }

  async authenticate(token: string): Promise<AdminActor> {
    let claims;
    try {
      claims = (
        await jwtVerify(token, new TextEncoder().encode(this.env.JWT_ACCESS_SECRET), {
          algorithms: ['HS256'],
          issuer: 'famfin-api',
          audience: 'famfin-admin',
          currentDate: this.clock.now(),
        })
      ).payload;
    } catch {
      throw new ApiError(401, 'unauthenticated', 'Founder sign-in required.');
    }
    if (typeof claims.sub !== 'string' || typeof claims.sid !== 'string')
      throw new ApiError(401, 'unauthenticated', 'Founder sign-in required.');
    const session = await this.live(claims.sid, claims.sub);
    return {
      userId: session.userId,
      sessionId: session.id,
      reauthenticatedAt: session.reauthenticatedAt,
    };
  }

  private async live(sessionId: string, userId: string) {
    const now = this.clock.now();
    const grant = await this.owner(userId);
    if (!grant)
      throw new ApiError(401, 'unauthenticated', 'Founder access is no longer available.');
    const row = await this.prisma.db.adminSession.findFirst({
      where: {
        id: sessionId,
        userId,
        revokedAt: null,
        expiresAt: { gt: now },
        lastSeenAt: { gt: new Date(now.getTime() - IDLE_MS) },
      },
    });
    if (!row) throw new ApiError(401, 'unauthenticated', 'Founder session expired. Sign in again.');
    // Conditional touch cannot revive a concurrently revoked or expired session.
    const touched = await this.prisma.db.adminSession.updateMany({
      where: {
        id: row.id,
        revokedAt: null,
        expiresAt: { gt: now },
        lastSeenAt: { gt: new Date(now.getTime() - IDLE_MS) },
      },
      data: { lastSeenAt: now },
    });
    if (!touched.count) throw new ApiError(401, 'unauthenticated', 'Founder session expired.');
    return row;
  }

  async refresh(raw: string) {
    const digest = this.crypto.tokenDigest('admin-refresh', raw);
    const row = await this.prisma.db.adminRefreshToken.findUnique({ where: { digest } });
    if (!row) throw new ApiError(401, 'unauthenticated', 'Founder sign-in required.');
    if (row.consumedAt) {
      await this.prisma.db.adminSession.updateMany({
        where: { id: row.sessionId },
        data: { revokedAt: this.clock.now() },
      });
      await this.audit.record({
        action: 'admin.refresh_reuse',
        outcome: 'denied',
        targetId: row.sessionId,
      });
      throw new ApiError(401, 'unauthenticated', 'Founder session revoked.');
    }
    const session = await this.prisma.db.adminSession.findUniqueOrThrow({
      where: { id: row.sessionId },
    });
    await this.live(session.id, session.userId);
    const refreshToken = this.crypto.randomToken();
    const rotated = await this.prisma.db.$transaction(async (tx) => {
      const used = await tx.adminRefreshToken.updateMany({
        where: { id: row.id, consumedAt: null },
        data: { consumedAt: this.clock.now() },
      });
      if (!used.count) return false;
      await tx.adminRefreshToken.create({
        data: {
          sessionId: row.sessionId,
          digest: this.crypto.tokenDigest('admin-refresh', refreshToken),
        },
      });
      return true;
    });
    if (!rotated) {
      await this.prisma.db.adminSession.updateMany({
        where: { id: row.sessionId },
        data: { revokedAt: this.clock.now() },
      });
      throw new ApiError(401, 'unauthenticated', 'Founder session revoked.');
    }
    return {
      accessToken: await this.sign(session.userId, session.id),
      refreshToken,
      expiresAt: session.expiresAt,
    };
  }

  async logout(raw?: string) {
    if (raw) {
      const token = await this.prisma.db.adminRefreshToken.findUnique({
        where: { digest: this.crypto.tokenDigest('admin-refresh', raw) },
      });
      if (token)
        await this.prisma.db.adminSession.updateMany({
          where: { id: token.sessionId },
          data: { revokedAt: this.clock.now() },
        });
    }
  }

  async me(actor: AdminActor) {
    const grant = await this.owner(actor.userId);
    return {
      id: actor.userId,
      fullName: grant!.user.fullName,
      email: grant!.user.email,
      role: 'platform_owner' as const,
    };
  }

  async reauthenticate(actor: AdminActor, password: string) {
    if (!(await this.limits.allow('admin-reauth', actor.userId, 5, 900)))
      throw new ApiError(429, 'rate_limited', 'Too many attempts.');
    const grant = await this.owner(actor.userId);
    if (!grant || !(await this.crypto.verifyPassword(grant.user.passwordHash, password))) {
      await this.audit.record({
        action: 'admin.reauthenticate',
        outcome: 'failure',
        actorUserId: actor.userId,
      });
      throw new ApiError(403, 'invalid_password', 'Password is incorrect.');
    }
    await this.prisma.db.adminSession.updateMany({
      where: { id: actor.sessionId, revokedAt: null },
      data: { reauthenticatedAt: this.clock.now() },
    });
    await this.audit.record({
      action: 'admin.reauthenticate',
      outcome: 'success',
      actorUserId: actor.userId,
    });
    return { status: 'verified' };
  }

  recent(actor: AdminActor) {
    if (this.clock.now().getTime() - actor.reauthenticatedAt.getTime() >= 5 * 60_000)
      throw new ApiError(
        403,
        'reauthentication_required',
        'Confirm your password before this action.',
      );
  }
}
