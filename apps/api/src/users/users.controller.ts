import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';
import { AuditService } from '../common/audit.service.js';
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

class PatchProfileDto {
  @ApiProperty({ minLength: 1, maxLength: 100 })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 100)
  fullName!: string;
}

class ProfileResponse {
  @ApiProperty() id!: string;
  @ApiProperty() email!: string;
  @ApiProperty() fullName!: string;
  @ApiProperty({ nullable: true }) emailVerifiedAt!: string | null;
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
    @Inject(AuditService) private readonly audit: AuditService,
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

  @Get('export.json')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Export your own profile and household membership data' })
  async exportOwnData(@Req() req: AppRequest) {
    const a = auth(req);
    const user = await this.prisma.db.user.findUniqueOrThrow({
      where: { id: a.userId },
      select: { id: true, email: true, fullName: true, emailVerifiedAt: true, createdAt: true },
    });
    const memberships = await this.prisma.db.householdMember.findMany({
      where: { userId: a.userId },
      select: {
        householdId: true,
        role: true,
        status: true,
        relationship: true,
        monthlyContribution: true,
        joinedAt: true,
        removedAt: true,
      },
      orderBy: { joinedAt: 'asc' },
    });
    await this.audit.record({
      action: 'user.export',
      outcome: 'success',
      actorUserId: a.userId,
      requestId: req.id,
      metadata: { membershipCount: memberships.length },
    });
    return {
      schemaVersion: 1,
      generatedAt: this.clock.now().toISOString(),
      profile: user,
      memberships: memberships.map((m) => ({
        ...m,
        monthlyContribution: m.monthlyContribution.toFixed(2),
      })),
    };
  }

  @Patch()
  @ApiOkResponse({ type: ProfileResponse })
  @ApiOperation({ summary: 'Update your profile name' })
  async patchProfile(@Body() dto: PatchProfileDto, @Req() req: AppRequest) {
    const a = auth(req);
    const user = await this.prisma.db.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id: a.userId },
        data: { fullName: dto.fullName },
      });
      await this.audit.record(
        {
          action: 'user.profile_update',
          outcome: 'success',
          actorUserId: a.userId,
          requestId: req.id,
          metadata: { fields: 'fullName' },
        },
        tx,
      );
      return updated;
    });
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      emailVerifiedAt: user.emailVerifiedAt?.toISOString() ?? null,
    };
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
