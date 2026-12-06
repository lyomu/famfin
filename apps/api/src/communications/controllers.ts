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
  SetMetadata,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AdminAuthService, PLATFORM_ADMIN } from '../admin/auth.service.js';
import { ENV } from '../config/env.token.js';
import type { Env } from '@famfin/config';
import { isTrustedOrigin } from '../auth/cookies.js';
import { ApiError } from '../common/errors.js';
import type { AppRequest } from '../common/request.js';
import { PageQuery } from '../common/finance-operations.js';
import { Public, Throttle } from '../common/decorators.js';
import { SupportService } from './support.service.js';
import { AnnouncementsService } from './announcements.service.js';
import {
  AnnouncementDto,
  EditAnnouncementDto,
  MessageDto,
  PublishDto,
  RecordId,
  TicketDto,
  TicketQuery,
  TicketStateDto,
  UnsubscribeDto,
} from './dto.js';
import {
  AnnouncementPageResponse,
  AnnouncementResponse,
  NoticePageResponse,
  PreviewResponse,
  StateResponse,
  ThreadResponse,
  TicketPageResponse,
} from './responses.js';

@ApiTags('support')
@ApiBearerAuth()
@ApiResponse({ status: 404, description: 'Missing ticket or belongs to another customer.' })
@Controller('support/tickets')
export class SupportController {
  constructor(@Inject(SupportService) private readonly support: SupportService) {}
  @Get()
  @ApiOkResponse({ type: TicketPageResponse })
  @ApiOperation({
    summary: 'Own private tickets; independent of household membership and subscription.',
  })
  list(@Req() req: AppRequest, @Query() query: TicketQuery) {
    return this.support.list(req.auth!.userId, query);
  }
  @Post()
  @ApiCreatedResponse({ type: StateResponse })
  create(@Req() req: AppRequest, @Body() dto: TicketDto) {
    return this.support.create(req.auth!.userId, dto);
  }
  @Get(':id')
  @ApiOkResponse({ type: ThreadResponse })
  detail(@Req() req: AppRequest, @Param() p: RecordId, @Query() query: TicketQuery) {
    return this.support.detail(req.auth!.userId, p.id, query);
  }
  @Post(':id/messages')
  @ApiCreatedResponse({ type: StateResponse })
  @ApiOperation({ summary: 'Reply to own ticket; reopens even resolved tickets.' })
  reply(@Req() req: AppRequest, @Param() p: RecordId, @Body() dto: MessageDto) {
    return this.support.reply(req.auth!.userId, p.id, dto);
  }
}

@ApiTags('platform-admin-support')
@ApiBearerAuth()
@SetMetadata(PLATFORM_ADMIN, true)
@Controller('admin/support')
export class AdminSupportController {
  constructor(
    @Inject(SupportService) private readonly support: SupportService,
    @Inject(ENV) private readonly env: Env,
  ) {}
  private trusted(req: AppRequest) {
    if (!isTrustedOrigin(req, this.env))
      throw new ApiError(403, 'invalid_origin', 'Trusted application request required.');
  }
  @Get()
  @ApiOkResponse({ type: TicketPageResponse })
  list(@Req() req: AppRequest, @Query() query: TicketQuery) {
    return this.support.list(req.admin!.userId, query, true);
  }
  @Get(':id')
  @ApiOkResponse({ type: ThreadResponse })
  detail(@Req() req: AppRequest, @Param() p: RecordId, @Query() query: TicketQuery) {
    return this.support.detail(req.admin!.userId, p.id, query, true);
  }
  @Post(':id/messages')
  @ApiCreatedResponse({ type: StateResponse })
  @ApiOperation({
    summary: 'Founder reply; ticket awaits customer response. Content is never emailed.',
  })
  reply(@Req() req: AppRequest, @Param() p: RecordId, @Body() dto: MessageDto) {
    this.trusted(req);
    return this.support.reply(req.admin!.userId, p.id, dto, true);
  }
  @Post(':id/state')
  @HttpCode(200)
  @ApiOkResponse({ type: StateResponse })
  state(@Req() req: AppRequest, @Param() p: RecordId, @Body() dto: TicketStateDto) {
    this.trusted(req);
    return this.support.state(req.admin!.userId, p.id, dto.status);
  }
}

@ApiTags('platform-admin-announcements')
@ApiBearerAuth()
@SetMetadata(PLATFORM_ADMIN, true)
@ApiResponse({ status: 409, description: 'Draft version, preview or state conflict.' })
@ApiResponse({
  status: 403,
  description:
    'Founder authentication, trusted origin, recent reauthentication or production broadcast approval required.',
})
@Controller('admin/announcements')
export class AdminAnnouncementsController {
  constructor(
    @Inject(AnnouncementsService) private readonly announcements: AnnouncementsService,
    @Inject(AdminAuthService) private readonly auth: AdminAuthService,
    @Inject(ENV) private readonly env: Env,
  ) {}
  private trusted(req: AppRequest, recent = false) {
    if (!isTrustedOrigin(req, this.env))
      throw new ApiError(403, 'invalid_origin', 'Trusted application request required.');
    if (recent) this.auth.recent(req.admin!);
  }
  @Get()
  @ApiOkResponse({ type: AnnouncementPageResponse })
  list(@Req() req: AppRequest, @Query() q: PageQuery) {
    return this.announcements.list(q, req.admin!.userId);
  }
  @Post()
  @ApiCreatedResponse({ type: AnnouncementResponse })
  draft(@Req() req: AppRequest, @Body() dto: AnnouncementDto) {
    this.trusted(req);
    return this.announcements.draft(req.admin!.userId, dto);
  }
  @Post(':id/draft')
  @HttpCode(200)
  @ApiOkResponse({ type: AnnouncementResponse })
  edit(@Req() req: AppRequest, @Param() p: RecordId, @Body() dto: EditAnnouncementDto) {
    this.trusted(req);
    return this.announcements.draft(req.admin!.userId, dto, p.id);
  }
  @Post(':id/preview')
  @HttpCode(200)
  @ApiOkResponse({ type: PreviewResponse })
  preview(@Req() req: AppRequest, @Param() p: RecordId) {
    this.trusted(req);
    return this.announcements.preview(req.admin!.userId, p.id);
  }
  @Post(':id/publish')
  @HttpCode(200)
  @ApiOkResponse({ type: StateResponse })
  @ApiOperation({
    summary:
      'Confirm current preview; freeze campaign content and eligible audience. Production email broadcasts blocked.',
  })
  publish(@Req() req: AppRequest, @Param() p: RecordId, @Body() dto: PublishDto) {
    this.trusted(req, true);
    return this.announcements.publish(req.admin!.userId, p.id, dto);
  }
  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOkResponse({ type: StateResponse })
  cancel(@Req() req: AppRequest, @Param() p: RecordId) {
    this.trusted(req);
    return this.announcements.stop(req.admin!.userId, p.id, 'canceled');
  }
  @Post(':id/archive')
  @HttpCode(200)
  @ApiOkResponse({ type: StateResponse })
  archive(@Req() req: AppRequest, @Param() p: RecordId) {
    this.trusted(req);
    return this.announcements.stop(req.admin!.userId, p.id, 'archived');
  }
}

@ApiTags('announcements')
@Controller('announcements')
export class AnnouncementsController {
  constructor(@Inject(AnnouncementsService) private readonly announcements: AnnouncementsService) {}
  @Get()
  @ApiBearerAuth()
  @ApiOkResponse({ type: NoticePageResponse })
  list(@Req() req: AppRequest, @Query() q: PageQuery) {
    return this.announcements.notices(req.auth!.userId, q);
  }
  @Post(':id/dismiss')
  @ApiBearerAuth()
  @HttpCode(200)
  dismiss(@Req() req: AppRequest, @Param() p: RecordId) {
    return this.announcements.dismiss(req.auth!.userId, p.id);
  }
  @Public()
  @Throttle('product-unsubscribe')
  @Post('unsubscribe')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Confirmed signed unsubscribe; changes product updates only. GET never changes consent.',
  })
  @ApiOkResponse({
    schema: { type: 'object', properties: { productUpdates: { type: 'boolean', enum: [false] } } },
  })
  unsubscribe(@Body() dto: UnsubscribeDto) {
    return this.announcements.unsubscribe(dto);
  }
}
