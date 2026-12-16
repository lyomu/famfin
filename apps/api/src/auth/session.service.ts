import type { Env } from '@famfin/config';
import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, ENV } from '../config/env.token.js';
import { AuditService } from '../common/audit.service.js';
import type { Db } from '../common/audit.service.js';
import type { Clock } from '../common/clock.js';
import { CryptoService } from '../common/crypto.service.js';
import { PrismaService } from '../common/prisma.service.js';
import { ACCESS_TOKEN_TTL_SECONDS, TokenService } from './token.service.js';

export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface IssuedSession {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  refreshExpiresAt: Date;
  activeHouseholdId: string | null;
}

@Injectable()
export class SessionService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CryptoService) private readonly crypto: CryptoService,
    @Inject(TokenService) private readonly tokens: TokenService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Most recently joined active membership (D03: explicit context; switchable afterwards). */
  private async pickHousehold(db: Db, userId: string): Promise<string | null> {
    const m = await db.householdMember.findFirst({
      where: { userId, status: 'active' },
      orderBy: { joinedAt: 'desc' },
      select: { householdId: true },
    });
    return m?.householdId ?? null;
  }

  async issue(input: {
    userId: string;
    deviceHash: string | null;
    userAgent?: string;
  }): Promise<IssuedSession> {
    const now = this.clock.now();
    const refreshToken = this.crypto.randomToken();
    const familyId = randomUUID();
    const activeHouseholdId = await this.pickHousehold(this.prisma.db, input.userId);
    const expiresAt = new Date(now.getTime() + REFRESH_TTL_MS);
    await this.prisma.db.refreshSession.create({
      data: {
        userId: input.userId,
        familyId,
        tokenHash: this.crypto.tokenDigest('refresh', refreshToken),
        activeHouseholdId,
        deviceHash: input.deviceHash,
        userAgent: input.userAgent?.slice(0, 200) ?? null,
        createdAt: now,
        expiresAt,
      },
    });
    return {
      accessToken: await this.tokens.sign({ sub: input.userId, sid: familyId }),
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      refreshToken,
      refreshExpiresAt: expiresAt,
      activeHouseholdId,
    };
  }

  /**
   * Rotates a refresh token. A token presented twice (reuse) revokes the whole family.
   * Returns null when the token is unknown, expired, revoked or reused.
   */
  async rotate(refreshToken: string, requestId?: string): Promise<IssuedSession | null> {
    const now = this.clock.now();
    const tokenHash = this.crypto.tokenDigest('refresh', refreshToken);
    const result = await this.prisma.db.$transaction(async (tx) => {
      const claimed = await tx.refreshSession.updateMany({
        where: { tokenHash, rotatedAt: null, revokedAt: null, expiresAt: { gt: now } },
        data: { rotatedAt: now },
      });
      if (claimed.count !== 1) return { kind: 'miss' as const };
      const old = await tx.refreshSession.findUniqueOrThrow({ where: { tokenHash } });
      const user = await tx.user.findUnique({ where: { id: old.userId } });
      if (
        !user ||
        user.status !== 'active' ||
        (this.env.EMAIL_OTP_REQUIRED && !user.emailVerifiedAt)
      ) {
        await tx.refreshSession.updateMany({
          where: { familyId: old.familyId, revokedAt: null },
          data: { revokedAt: now, revokedReason: 'user_inactive' },
        });
        return { kind: 'miss' as const };
      }
      // Keep the active household only while membership is still active.
      let active = old.activeHouseholdId;
      if (active) {
        const m = await tx.householdMember.findFirst({
          where: { userId: old.userId, householdId: active, status: 'active' },
          select: { id: true },
        });
        if (!m) active = await this.pickHousehold(tx, old.userId);
      }
      const next = this.crypto.randomToken();
      const expiresAt = new Date(now.getTime() + REFRESH_TTL_MS);
      await tx.refreshSession.create({
        data: {
          userId: old.userId,
          familyId: old.familyId,
          tokenHash: this.crypto.tokenDigest('refresh', next),
          activeHouseholdId: active,
          deviceHash: old.deviceHash,
          userAgent: old.userAgent,
          createdAt: now,
          expiresAt,
        },
      });
      return {
        kind: 'ok' as const,
        userId: old.userId,
        familyId: old.familyId,
        next,
        expiresAt,
        active,
      };
    });

    if (result.kind === 'ok') {
      return {
        accessToken: await this.tokens.sign({ sub: result.userId, sid: result.familyId }),
        expiresIn: ACCESS_TOKEN_TTL_SECONDS,
        refreshToken: result.next,
        refreshExpiresAt: result.expiresAt,
        activeHouseholdId: result.active,
      };
    }

    // Reuse detection: the token exists but was already rotated or revoked.
    const seen = await this.prisma.db.refreshSession.findUnique({ where: { tokenHash } });
    if (seen && (seen.rotatedAt || seen.revokedAt)) {
      await this.revokeFamily(seen.familyId, 'reuse_detected');
      await this.audit.record({
        action: 'auth.refresh_reuse_detected',
        outcome: 'denied',
        actorUserId: seen.userId,
        requestId,
        metadata: {},
      });
    }
    return null;
  }

  async revokeFamily(familyId: string, reason: string): Promise<void> {
    await this.prisma.db.refreshSession.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: this.clock.now(), revokedReason: reason },
    });
  }

  async revokeToken(refreshToken: string): Promise<string | null> {
    const row = await this.prisma.db.refreshSession.findUnique({
      where: { tokenHash: this.crypto.tokenDigest('refresh', refreshToken) },
    });
    if (!row) return null;
    await this.revokeFamily(row.familyId, 'logout');
    return row.userId;
  }

  /** Revokes every live session of the user (password reset / change). */
  async revokeAllForUser(userId: string, exceptFamilyId?: string, reason = 'password_change') {
    await this.prisma.db.refreshSession.updateMany({
      where: {
        userId,
        revokedAt: null,
        ...(exceptFamilyId ? { familyId: { not: exceptFamilyId } } : {}),
      },
      data: { revokedAt: this.clock.now(), revokedReason: reason },
    });
  }

  /** Live session row for an access token's session family, or null if revoked/expired. */
  async liveSession(familyId: string, userId: string) {
    return this.prisma.db.refreshSession.findFirst({
      where: {
        familyId,
        userId,
        revokedAt: null,
        rotatedAt: null,
        expiresAt: { gt: this.clock.now() },
      },
    });
  }
}
