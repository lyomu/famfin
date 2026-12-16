import { AdminAuthService, PLATFORM_ADMIN } from '../admin/auth.service.js';
import { Inject, Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { MemberRole } from '@famfin/db';
import type { Env } from '@famfin/config';
import { ENV } from '../config/env.token.js';
import { SessionService } from '../auth/session.service.js';
import { TokenService } from '../auth/token.service.js';
import { allows } from '../entitlement/entitlement.js';
import type { AccessKind } from '../entitlement/entitlement.js';
import { EntitlementService } from '../entitlement/entitlement.service.js';
import { AuditService } from './audit.service.js';
import { CryptoService } from './crypto.service.js';
import { HOUSEHOLD_KEY, PUBLIC_KEY, ROLES_KEY, THROTTLE_KEY } from './decorators.js';
import { ApiError } from './errors.js';
import { PrismaService } from './prisma.service.js';
import { RateLimitService } from './rate-limit.service.js';
import type { AppRequest } from './request.js';

function reflect<T>(reflector: Reflector, key: string, ctx: ExecutionContext): T | undefined {
  return reflector.getAllAndOverride<T>(key, [ctx.getHandler(), ctx.getClass()]);
}

/** Per-IP throttle for routes marked @Throttle (auth surface). Applies before authentication. */
@Injectable()
export class ThrottleGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
    @Inject(CryptoService) private readonly crypto: CryptoService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const bucket = reflect<string>(this.reflector, THROTTLE_KEY, ctx);
    if (!bucket) return true;
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const route = `${req.method}:${req.route?.path ?? req.path}`;
    const ok = await this.limits.allow(
      `ip-${bucket}`,
      this.crypto.sha256(`${req.ip}|${route}`),
      this.env.RATE_LIMIT_AUTH_PER_MINUTE,
      60,
    );
    if (!ok) throw new ApiError(429, 'rate_limited', 'Too many requests. Try again shortly.');
    return true;
  }
}

/** Authentication. Deny by default: every route needs a valid session unless marked @Public. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(AdminAuthService) private readonly admin: AdminAuthService,
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(TokenService) private readonly tokens: TokenService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (reflect<boolean>(this.reflector, PUBLIC_KEY, ctx)) return true;
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (reflect<boolean>(this.reflector, PLATFORM_ADMIN, ctx)) {
      if (!token) throw new ApiError(401, 'unauthenticated', 'Founder sign-in required.');
      req.admin = await this.admin.authenticate(token);
      return true;
    }
    const claims = token ? await this.tokens.verify(token) : null;
    if (!claims) throw new ApiError(401, 'unauthenticated', 'Authentication required.');

    // Revocation and removal take effect immediately: state is re-read on every request.
    const session = await this.sessions.liveSession(claims.sid, claims.sub);
    if (!session) throw new ApiError(401, 'unauthenticated', 'Session is no longer valid.');
    const user = await this.prisma.db.user.findUnique({
      where: { id: claims.sub },
      select: { status: true, emailVerifiedAt: true },
    });
    if (!user || user.status !== 'active') {
      throw new ApiError(401, 'unauthenticated', 'Session is no longer valid.');
    }
    if (this.env.EMAIL_OTP_REQUIRED && !user.emailVerifiedAt) {
      throw new ApiError(403, 'email_not_verified', 'Verify your email to continue.');
    }
    req.auth = {
      userId: claims.sub,
      familyId: claims.sid,
      activeHouseholdId: session.activeHouseholdId,
    };
    return true;
  }
}

/**
 * Tenant resolution + RBAC + entitlement for @HouseholdScoped routes. The household and the role
 * come from the database (active membership of the session's active household), never from the
 * client or the token.
 */
@Injectable()
export class HouseholdGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(EntitlementService) private readonly entitlement: EntitlementService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const access = reflect<AccessKind>(this.reflector, HOUSEHOLD_KEY, ctx);
    if (!access) return true;
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const auth = req.auth;
    if (!auth) throw new ApiError(401, 'unauthenticated', 'Authentication required.');
    if (!auth.activeHouseholdId) {
      throw new ApiError(403, 'no_active_household', 'Select a household first.');
    }
    const member = await this.prisma.db.householdMember.findFirst({
      where: { userId: auth.userId, householdId: auth.activeHouseholdId, status: 'active' },
      select: {
        id: true,
        role: true,
        household: { select: { closedAt: true, suspendedAt: true } },
      },
    });
    if (!member) throw new ApiError(403, 'not_a_member', 'You are not a member of this household.');
    // D10: a closed household is fully inaccessible, independent of entitlement status. Export
    // or transfer must happen before closing; this is deliberately stricter than past_due/expired.
    if (member.household.closedAt)
      throw new ApiError(403, 'household_closed', 'This household has been closed.');

    if (member.household.suspendedAt && (access === 'read' || access === 'write'))
      throw new ApiError(
        403,
        'household_suspended',
        'This household is temporarily restricted. Contact support.',
      );

    const roles = reflect<MemberRole[]>(this.reflector, ROLES_KEY, ctx);
    if (roles && !roles.includes(member.role)) {
      await this.audit.record({
        action: 'authz.role_denied',
        outcome: 'denied',
        actorUserId: auth.userId,
        householdId: auth.activeHouseholdId,
        requestId: req.id,
        metadata: { role: member.role, route: `${req.method} ${req.route?.path ?? req.path}` },
      });
      throw new ApiError(403, 'forbidden', 'Your role does not permit this action.');
    }

    // Entitlement runs after authentication and role checks (docs/03).
    const status = await this.entitlement.statusFor(auth.activeHouseholdId);
    if (!allows(status, access)) {
      throw new ApiError(
        402,
        'subscription_restricted',
        status === 'past_due'
          ? 'Your subscription payment is overdue. The household is read-only until it is renewed.'
          : 'Your trial or subscription has ended. The owner can subscribe to restore access.',
      );
    }
    req.household = { householdId: auth.activeHouseholdId, memberId: member.id, role: member.role };
    return true;
  }
}
