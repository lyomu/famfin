import { Body, Controller, Get, Inject, Patch, Req } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';
import { AuditService } from '../common/audit.service.js';
import { ApiError } from '../common/errors.js';
import { PrismaService } from '../common/prisma.service.js';
import type { AppRequest } from '../common/request.js';

export class PreferencesDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() billReminders?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() budgetAlerts?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() billingEmails?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() productUpdates?: boolean;
}

export class PreferencesResponse {
  @ApiProperty() billReminders!: boolean;
  @ApiProperty() budgetAlerts!: boolean;
  @ApiProperty() billingEmails!: boolean;
  @ApiProperty() productUpdates!: boolean;
}

const defaults: PreferencesResponse = {
  billReminders: true,
  budgetAlerts: true,
  billingEmails: true,
  productUpdates: false,
};
function caller(req: AppRequest): string {
  if (!req.auth) throw new ApiError(401, 'unauthenticated', 'Authentication required.');
  return req.auth.userId;
}

@ApiTags('notifications')
@ApiBearerAuth()
@Controller('notifications/preferences')
export class PreferencesController {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get()
  @ApiOkResponse({ type: PreferencesResponse })
  @ApiOperation({ summary: 'Own notification preferences; available without an active household' })
  async get(@Req() req: AppRequest): Promise<PreferencesResponse> {
    const row = await this.prisma.db.notificationPreferences.findUnique({
      where: { userId: caller(req) },
    });
    return row
      ? {
          billReminders: row.billReminders,
          budgetAlerts: row.budgetAlerts,
          billingEmails: row.billingEmails,
          productUpdates: row.productUpdates,
        }
      : defaults;
  }

  @Patch()
  @ApiOkResponse({ type: PreferencesResponse })
  @ApiOperation({ summary: 'Update own optional notification preferences' })
  async patch(@Req() req: AppRequest, @Body() dto: PreferencesDto): Promise<PreferencesResponse> {
    const userId = caller(req);
    if (dto.billingEmails === false)
      throw new ApiError(422, 'mandatory_notification', 'Billing emails cannot be disabled.');
    const fields = Object.keys(dto);
    const result = await this.prisma.db.$transaction(async (tx) => {
      const row = await tx.notificationPreferences.upsert({
        where: { userId },
        create: { userId, ...dto },
        update: dto,
      });
      await this.audit.record(
        {
          action: 'notifications.preferences_update',
          outcome: 'success',
          actorUserId: userId,
          requestId: req.id,
          metadata: { fields: fields.join(',') },
        },
        tx,
      );
      return row;
    });
    return {
      billReminders: result.billReminders,
      budgetAlerts: result.budgetAlerts,
      billingEmails: result.billingEmails,
      productUpdates: result.productUpdates,
    };
  }
}
