import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ChangePasswordDto } from '../auth/dto.js';
import { AuthService } from '../auth/auth.service.js';
import { SessionService } from '../auth/session.service.js';
import { CLOCK } from '../config/env.token.js';
import { ApiError } from '../common/errors.js';
import { PrismaService } from '../common/prisma.service.js';
import type { AppRequest } from '../common/request.js';
import type { Clock } from '../common/clock.js';
import { HouseholdsService } from '../households/households.service.js';
import { IdParam } from '../households/dto.js';

function auth(req: AppRequest) {
  if (!req.auth) throw new ApiError(401, 'unauthenticated', 'Authentication required.');
  return req.auth;
}

/** Personal profile and security. Authenticated only; available in every subscription state (D04). */
@ApiTags('users')
@ApiBearerAuth()
@Controller('users/me')
export class UsersController {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(HouseholdsService) private readonly households: HouseholdsService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(AuthService) private readonly authService: AuthService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @Get()
  async me(@Req() req: AppRequest) {
    const a = auth(req);
    const user = await this.prisma.db.user.findUniqueOrThrow({ where: { id: a.userId } });
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      emailVerifiedAt: user.emailVerifiedAt?.toISOString() ?? null,
      activeHouseholdId: a.activeHouseholdId,
      households: await this.households.listMine(a.userId, a.activeHouseholdId),
    };
  }

  @Get('sessions')
  @ApiOperation({ summary: 'Your live sessions (no tokens are ever returned)' })
  async listSessions(@Req() req: AppRequest) {
    const a = auth(req);
    const rows = await this.prisma.db.refreshSession.findMany({
      where: {
        userId: a.userId,
        revokedAt: null,
        rotatedAt: null,
        expiresAt: { gt: this.clock.now() },
      },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((s) => ({
      id: s.id,
      lastRefreshedAt: s.createdAt.toISOString(),
      userAgent: s.userAgent,
      current: s.familyId === a.familyId,
    }));
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  async revokeSession(@Param() p: IdParam, @Req() req: AppRequest) {
    const a = auth(req);
    const row = await this.prisma.db.refreshSession.findFirst({
      where: { id: p.id, userId: a.userId, revokedAt: null, rotatedAt: null },
    });
    if (!row) throw new ApiError(404, 'not_found', 'Session not found.');
    await this.sessions.revokeFamily(row.familyId, 'user_revoked');
  }

  @Post('password/change')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Change password (re-authenticates with the current password; other sessions end)',
  })
  async changePassword(@Body() dto: ChangePasswordDto, @Req() req: AppRequest) {
    const a = auth(req);
    await this.authService.changePassword(a.userId, a.familyId, dto, { requestId: req.id });
  }
}
