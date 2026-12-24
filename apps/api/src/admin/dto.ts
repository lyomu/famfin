import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, Length, Matches } from 'class-validator';
import { PageQuery } from '../common/finance-operations.js';

export class AdminQuery extends PageQuery {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 120) q?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(0, 32) status?: string;
  @ApiPropertyOptional({ enum: ['true', 'false'], description: 'users only' })
  @IsOptional()
  @IsIn(['true', 'false'])
  verified?: string;
}
export const ACTIVITY_KINDS = ['signin', 'security', 'household', 'support', 'finance'] as const;
export class AdminActivityQuery extends PageQuery {
  @ApiPropertyOptional({ enum: ACTIVITY_KINDS })
  @IsOptional()
  @IsIn(ACTIVITY_KINDS)
  kind?: (typeof ACTIVITY_KINDS)[number];
}
export class AdminUserParam {
  @ApiProperty() @IsUUID() id!: string;
}
export class AdminSettingsDto {
  @ApiProperty({ enum: ['KES', 'USD'] }) @IsIn(['KES', 'USD']) currency!: 'KES' | 'USD';
}
export class AdminResourceParam {
  @ApiProperty({
    enum: [
      'users',
      'households',
      'subscriptions',
      'invoices',
      'payments',
      'emails',
      'privacy',
      'holds',
      'audit',
    ],
  })
  @IsIn([
    'users',
    'households',
    'subscriptions',
    'invoices',
    'payments',
    'emails',
    'privacy',
    'holds',
    'audit',
  ])
  resource!:
    | 'users'
    | 'households'
    | 'subscriptions'
    | 'invoices'
    | 'payments'
    | 'emails'
    | 'privacy'
    | 'holds'
    | 'audit';
}
export class AdminRecordParam extends AdminResourceParam {
  @ApiProperty() @IsUUID() id!: string;
}
export class AdminActionDto {
  @ApiProperty({
    enum: [
      'suspend',
      'reactivate',
      'revoke_sessions',
      'revoke_session',
      'retry',
      'review',
      'approve',
      'decline',
      'complete_external',
      'release',
    ],
  })
  @IsIn([
    'suspend',
    'reactivate',
    'revoke_sessions',
    'revoke_session',
    'retry',
    'review',
    'approve',
    'decline',
    'complete_external',
    'release',
  ])
  action!: string;
  @ApiProperty()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 500)
  reason!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 200) evidenceReference?: string;
  @ApiPropertyOptional({ enum: ['24h', '7d', '30d', 'indefinite'], description: 'suspend only' })
  @IsOptional()
  @IsIn(['24h', '7d', '30d', 'indefinite'])
  duration?: string;
  @ApiPropertyOptional({ description: 'suspend: email the account holder' })
  @IsOptional()
  @IsBoolean()
  notify?: boolean;
  @ApiPropertyOptional({ description: 'revoke_sessions: require a password reset' })
  @IsOptional()
  @IsBoolean()
  requireReset?: boolean;
  @ApiPropertyOptional({ description: 'revoke_session: the session to end' })
  @IsOptional()
  @IsUUID()
  sessionId?: string;
}
export class AdminPasswordDto {
  @ApiProperty() @IsString() @Length(1, 128) password!: string;
}
export class CreateHoldDto {
  @ApiProperty({ enum: ['household', 'provider_event'] })
  @IsIn(['household', 'provider_event'])
  subjectType!: 'household' | 'provider_event';
  @ApiProperty() @IsUUID() subjectId!: string;
  @ApiProperty()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 500)
  reason!: string;
  @ApiPropertyOptional({ description: 'UTC ISO timestamp; omitted holds remain until released.' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/)
  expiresAt?: string;
}
