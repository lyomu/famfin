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
  Put,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsString, Length } from 'class-validator';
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
import { AvatarDto, avatarDataUrl, parseAvatar } from './avatar.js';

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

const DATA_RIGHTS_TYPES = ['erasure', 'export'] as const;

class DataRightsRequestDto {
  @ApiProperty({ enum: DATA_RIGHTS_TYPES })
  @IsIn(DATA_RIGHTS_TYPES)
  type!: (typeof DATA_RIGHTS_TYPES)[number];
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
    const user = await this.prisma.db.user.findUniqueOrThrow({
      where: { id: a.userId },
      include: { avatar: { select: { updatedAt: true } } },
    });
    const settings = await this.prisma.db.platformSettings.findUnique({ where: { id: 1 } });
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      emailVerifiedAt: user.emailVerifiedAt?.toISOString() ?? null,
      activeHouseholdId: a.activeHouseholdId,
      currency: settings?.currency ?? 'KES',
      avatarUpdatedAt: user.avatar?.updatedAt.toISOString() ?? null,
      households: await this.households.listMine(a.userId, a.activeHouseholdId),
    };
  }

  @Get('avatar')
  @Header('Cache-Control', 'private, no-store')
  async avatar(@Req() req: AppRequest) {
    const row = await this.prisma.db.userAvatar.findUnique({ where: { userId: auth(req).userId } });
    return { dataUrl: row ? avatarDataUrl(row) : null };
  }

  @Put('avatar')
  @HttpCode(204)
  @ApiOperation({ summary: 'Set your profile photo (visible to members of your households)' })
  async setAvatar(@Body() dto: AvatarDto, @Req() req: AppRequest) {
    const a = auth(req);
    const image = { ...parseAvatar(dto.dataUrl), updatedAt: this.clock.now() };
    await this.prisma.db.$transaction(async (tx) => {
      await tx.userAvatar.upsert({
        where: { userId: a.userId },
        create: { userId: a.userId, ...image },
        update: image,
      });
      await this.audit.record(
        {
          action: 'user.profile_update',
          outcome: 'success',
          actorUserId: a.userId,
          requestId: req.id,
          metadata: { fields: 'avatar' },
        },
        tx,
      );
    });
  }

  @Delete('avatar')
  @HttpCode(204)
  async removeAvatar(@Req() req: AppRequest) {
    const a = auth(req);
    await this.prisma.db.userAvatar.deleteMany({ where: { userId: a.userId } });
    await this.audit.record({
      action: 'user.profile_update',
      outcome: 'success',
      actorUserId: a.userId,
      requestId: req.id,
      metadata: { fields: 'avatar' },
    });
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
    const avatar = await this.prisma.db.userAvatar.findUnique({ where: { userId: a.userId } });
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
      photo: avatar ? avatarDataUrl(avatar) : null,
      memberships: memberships.map((m) => ({
        ...m,
        monthlyContribution: m.monthlyContribution.toFixed(2),
      })),
    };
  }

  @Get('data-requests')
  @ApiOperation({ summary: 'D10: your own export/erasure request history' })
  async listDataRequests(@Req() req: AppRequest) {
    const a = auth(req);
    const rows = await this.prisma.db.dataRightsRequest.findMany({
      where: { userId: a.userId },
      orderBy: { requestedAt: 'desc' },
    });
    return rows.map((r) => ({
      id: r.id,
      type: r.type,
      status: r.status,
      requestedAt: r.requestedAt.toISOString(),
      resolvedAt: r.resolvedAt?.toISOString() ?? null,
    }));
  }

  @Post('data-requests')
  @HttpCode(202)
  @ApiOperation({
    summary:
      'D10: submit a data-rights request. Export is immediate via GET /users/me/export.json; ' +
      'erasure is recorded for operator/legal review and never auto-executed.',
  })
  async submitDataRequest(@Body() dto: DataRightsRequestDto, @Req() req: AppRequest) {
    const a = auth(req);
    try {
      const created = await this.prisma.db.dataRightsRequest.create({
        data: { userId: a.userId, type: dto.type },
      });
      await this.audit.record({
        action: 'user.data_rights_request',
        outcome: 'success',
        actorUserId: a.userId,
        requestId: req.id,
        targetType: 'data_rights_request',
        targetId: created.id,
        metadata: { type: dto.type },
      });
      return { id: created.id, type: created.type, status: created.status };
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002')
        throw new ApiError(
          409,
          'request_pending',
          'A request of this type is already pending review.',
        );
      throw e;
    }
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
