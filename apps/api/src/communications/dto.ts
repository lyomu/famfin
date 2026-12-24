import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Min,
} from 'class-validator';
import { PageQuery } from '../common/finance-operations.js';
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
export const TICKET_CATEGORIES = ['account', 'billing', 'transactions', 'household', 'other'];
export class RecordId {
  @ApiProperty() @IsUUID() id!: string;
}
export class MessageDto {
  @ApiProperty({ maxLength: 5000 }) @Transform(trim) @IsString() @Length(1, 5000) body!: string;
}
export class TicketDto extends MessageDto {
  @ApiProperty({ maxLength: 160 }) @Transform(trim) @IsString() @Length(1, 160) subject!: string;
  @ApiPropertyOptional({ enum: TICKET_CATEGORIES })
  @IsOptional()
  @IsIn(TICKET_CATEGORIES)
  category?: string;
}
export class TicketQuery extends PageQuery {
  @ApiPropertyOptional({ enum: ['open', 'awaiting_customer', 'resolved'] })
  @IsOptional()
  @IsIn(['open', 'awaiting_customer', 'resolved'])
  status?: string;
}
export class TicketStateDto {
  @ApiProperty({ enum: ['open', 'awaiting_customer', 'resolved'] })
  @IsIn(['open', 'awaiting_customer', 'resolved'])
  status!: string;
}
export class AnnouncementDto {
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 160) title!: string;
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 5000) body!: string;
  @ApiProperty() @IsBoolean() emailEnabled!: boolean;
  @ApiProperty({
    description: 'ISO 8601 timestamp with timezone; publication may be immediate or scheduled.',
  })
  @IsDateString({ strict: true })
  startsAt!: string;
  @ApiProperty() @IsDateString({ strict: true }) expiresAt!: string;
}
export class EditAnnouncementDto extends AnnouncementDto {
  @ApiProperty() @IsInt() @Min(1) version!: number;
}
export class PublishDto {
  @ApiProperty({
    description: 'Short-lived token returned by preview; bound to founder and draft version.',
  })
  @IsString()
  @Length(1, 400)
  previewToken!: string;
  @ApiProperty({ enum: [true] }) @IsIn([true]) confirmed!: boolean;
}
export class UnsubscribeDto {
  @ApiProperty() @IsUUID() userId!: string;
  @ApiProperty() @IsUUID() campaignId!: string;
  @ApiProperty() @IsString() @Length(64, 64) token!: string;
}
