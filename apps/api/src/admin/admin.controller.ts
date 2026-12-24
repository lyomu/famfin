import {
  AdminChallengeResponse,
  AdminTokenResponse,
  AdminActionResponse,
  AdminTableResponse,
  AdminDetailResponse,
  AdminProfileResponse,
  AdminOverviewResponse,
} from './responses.js';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  SetMetadata,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiOkResponse,
  ApiAcceptedResponse,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import type { Env } from '@famfin/config';
import { ENV } from '../config/env.token.js';
import type { AppRequest } from '../common/request.js';
import { Public, Throttle } from '../common/decorators.js';
import { ApiError } from '../common/errors.js';
import { AuditService } from '../common/audit.service.js';
import { LoginDto, VerifyOtpDto, ResendOtpDto } from '../auth/dto.js';
import { isTrustedOrigin, parseCookies } from '../auth/cookies.js';
import {
  AdminAuthService,
  ADMIN_COOKIE,
  ADMIN_COOKIE_PATH,
  PLATFORM_ADMIN,
} from './auth.service.js';
import { AdminOperationsService } from './operations.service.js';
import {
  AdminActionDto,
  AdminActivityQuery,
  AdminSettingsDto,
  AdminUserParam,
  AdminPasswordDto,
  AdminQuery,
  AdminRecordParam,
  AdminResourceParam,
  CreateHoldDto,
} from './dto.js';

@ApiTags('platform-admin')
@ApiBearerAuth()
@ApiResponse({
  status: 401,
  description: 'Founder authentication required; customer tokens are rejected.',
})
@ApiResponse({
  status: 403,
  description: 'Founder grant or recent password reauthentication required.',
})
@SetMetadata(PLATFORM_ADMIN, true)
@Controller('admin')
export class AdminController {
  constructor(
    @Inject(AdminAuthService) private readonly auth: AdminAuthService,
    @Inject(AdminOperationsService) private readonly operations: AdminOperationsService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {}
  private trusted(req: AppRequest) {
    if (!isTrustedOrigin(req, this.env))
      throw new ApiError(403, 'invalid_origin', 'Trusted application request required.');
  }
  private cookie(res: Response, token: string, expiresAt: Date) {
    res.cookie(ADMIN_COOKIE, token, {
      httpOnly: true,
      secure: this.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: ADMIN_COOKIE_PATH,
      expires: expiresAt,
    });
  }
  private rawCookie(req: AppRequest) {
    return parseCookies(req.headers.cookie)[ADMIN_COOKIE];
  }

  @Public()
  @Throttle('admin-auth')
  @Post('auth/login')
  @HttpCode(202)
  @ApiOperation({
    summary:
      'Founder password check; returns an admin-only email challenge, or a session when ADMIN_OTP_REQUIRED is false',
  })
  @ApiAcceptedResponse({ type: AdminChallengeResponse })
  async login(
    @Req() req: AppRequest,
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.trusted(req);
    const result = await this.auth.login(dto.email, dto.password, req.id);
    if ('challengeId' in result) return result;
    this.cookie(res, result.refreshToken, result.expiresAt);
    return { accessToken: result.accessToken };
  }

  @Public()
  @Throttle('admin-auth')
  @Post('auth/verify')
  @HttpCode(200)
  @ApiOperation({ summary: 'Consume admin-only OTP and issue separate founder session' })
  @ApiOkResponse({ type: AdminTokenResponse })
  async verify(
    @Req() req: AppRequest,
    @Body() dto: VerifyOtpDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.trusted(req);
    const result = await this.auth.verify(dto.challengeId, dto.code, req.id);
    this.cookie(res, result.refreshToken, result.expiresAt);
    return { accessToken: result.accessToken };
  }
  @Public()
  @Throttle('admin-auth')
  @Post('auth/resend')
  @HttpCode(202)
  resend(@Req() req: AppRequest, @Body() dto: ResendOtpDto) {
    this.trusted(req);
    return this.auth.resend(dto.challengeId);
  }

  @Public()
  @Throttle('admin-auth')
  @Post('auth/refresh')
  @HttpCode(200)
  @ApiOkResponse({ type: AdminTokenResponse })
  async refresh(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    this.trusted(req);
    const raw = this.rawCookie(req);
    if (!raw) throw new ApiError(401, 'unauthenticated', 'Founder sign-in required.');
    try {
      const result = await this.auth.refresh(raw);
      this.cookie(res, result.refreshToken, result.expiresAt);
      return { accessToken: result.accessToken };
    } catch (error) {
      res.clearCookie(ADMIN_COOKIE, { path: ADMIN_COOKIE_PATH });
      throw error;
    }
  }
  @Public()
  @Throttle('admin-auth')
  @Post('auth/logout')
  @HttpCode(204)
  async logout(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    this.trusted(req);
    await this.auth.logout(this.rawCookie(req));
    res.clearCookie(ADMIN_COOKIE, { path: ADMIN_COOKIE_PATH });
  }

  @Get('auth/me')
  @ApiOkResponse({ type: AdminProfileResponse })
  me(@Req() req: AppRequest) {
    return this.auth.me(req.admin!);
  }
  @Post('auth/reauthenticate')
  @HttpCode(200)
  reauthenticate(@Req() req: AppRequest, @Body() dto: AdminPasswordDto) {
    this.trusted(req);
    return this.auth.reauthenticate(req.admin!, dto.password);
  }

  @Get('overview')
  @ApiOperation({
    summary: 'Platform metadata and test subscription collections; no household finance aggregates',
  })
  @ApiOkResponse({ type: AdminOverviewResponse })
  overview() {
    return this.operations.overview();
  }
  @Get('health')
  @ApiOperation({ summary: 'Dependency probes, worker heartbeat and bounded backlog metrics' })
  health() {
    return this.operations.systemHealth();
  }

  @Post('holds')
  @HttpCode(201)
  @ApiOperation({
    summary: 'Place an attributed preservation hold; does not enable retention jobs',
  })
  async createHold(@Req() req: AppRequest, @Body() dto: CreateHoldDto) {
    try {
      this.trusted(req);
      this.auth.recent(req.admin!);
      return await this.operations.createHold(dto, req.admin!, req.id);
    } catch (error) {
      await this.audit.record({
        action: 'admin.holds.create',
        outcome: 'denied',
        actorUserId: req.admin!.userId,
        requestId: req.id,
        targetType: dto.subjectType,
        targetId: dto.subjectId,
      });
      throw error;
    }
  }

  @Get('settings')
  @ApiOperation({ summary: 'Platform settings (recent password confirmation required)' })
  settings(@Req() req: AppRequest) {
    this.auth.recent(req.admin!);
    return this.operations.settings();
  }

  @Post('settings')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Set the display currency; relabels household amounts, converts nothing',
  })
  async updateSettings(@Req() req: AppRequest, @Body() dto: AdminSettingsDto) {
    try {
      this.trusted(req);
      this.auth.recent(req.admin!);
      return await this.operations.updateSettings(dto.currency, req.admin!, req.id);
    } catch (error) {
      await this.audit.record({
        action: 'admin.settings.update',
        outcome: 'denied',
        actorUserId: req.admin!.userId,
        requestId: req.id,
        targetType: 'settings',
      });
      throw error;
    }
  }

  @Get('users/:id/activity')
  @ApiOperation({ summary: 'Allowlisted account activity; never amounts or descriptions' })
  async activity(
    @Req() req: AppRequest,
    @Param() p: AdminUserParam,
    @Query() query: AdminActivityQuery,
  ) {
    const result = await this.operations.activity(p.id, query);
    await this.audit.record({
      action: 'admin.detail',
      outcome: 'success',
      actorUserId: req.admin!.userId,
      requestId: req.id,
      targetType: 'users',
      targetId: p.id,
    });
    return result;
  }

  @Get(':resource')
  @ApiOperation({
    summary: 'Paginated allowlisted platform metadata; subscription status filter is stored state',
  })
  @ApiOkResponse({ type: AdminTableResponse })
  async list(@Req() req: AppRequest, @Param() p: AdminResourceParam, @Query() query: AdminQuery) {
    const result = await this.operations.list(p.resource, query);
    await this.audit.record({
      action: 'admin.list',
      outcome: 'success',
      actorUserId: req.admin!.userId,
      requestId: req.id,
      targetType: p.resource,
      metadata: { count: result.items.length },
    });
    return result;
  }
  @Get(':resource/:id')
  @ApiOperation({ summary: 'Allowlisted record details and bounded related operational records' })
  @ApiOkResponse({ type: AdminDetailResponse })
  async detail(@Req() req: AppRequest, @Param() p: AdminRecordParam) {
    const result = await this.operations.detail(p.resource, p.id);
    await this.audit.record({
      action: 'admin.detail',
      outcome: 'success',
      actorUserId: req.admin!.userId,
      requestId: req.id,
      targetType: p.resource,
      targetId: p.id,
    });
    return result;
  }
  @Post(':resource/:id/actions')
  @HttpCode(202)
  @ApiOperation({
    summary:
      'Audited corrective operation with reason; never changes money, verifies payments or deletes customer data',
  })
  @ApiAcceptedResponse({ type: AdminActionResponse })
  async action(@Req() req: AppRequest, @Param() p: AdminRecordParam, @Body() dto: AdminActionDto) {
    try {
      this.trusted(req);
      this.auth.recent(req.admin!);
      return await this.operations.action(p.resource, p.id, dto, req.admin!, req.id);
    } catch (error) {
      await this.audit.record({
        action: `admin.${p.resource}.${dto.action}`,
        outcome: 'denied',
        actorUserId: req.admin!.userId,
        requestId: req.id,
        targetType: p.resource,
        targetId: p.id,
      });
      throw error;
    }
  }
}
