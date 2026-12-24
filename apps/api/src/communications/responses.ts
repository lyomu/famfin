import { ApiProperty } from '@nestjs/swagger';
export class TicketSummaryResponse {
  @ApiProperty() id!: string;
  @ApiProperty() subject!: string;
  @ApiProperty({ type: String, nullable: true }) category!: string | null;
  @ApiProperty({ enum: ['open', 'awaiting_customer', 'resolved'] }) status!: string;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}
export class MessageResponse {
  @ApiProperty() id!: string;
  @ApiProperty() body!: string;
  @ApiProperty({ enum: ['customer', 'founder'] }) authorKind!: string;
  @ApiProperty() createdAt!: Date;
}
export class MessagePageResponse {
  @ApiProperty({ type: [MessageResponse] }) items!: MessageResponse[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
}
export class TicketPageResponse {
  @ApiProperty({ type: [TicketSummaryResponse] }) items!: TicketSummaryResponse[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
}
export class ThreadResponse {
  @ApiProperty() id!: string;
  @ApiProperty() subject!: string;
  @ApiProperty({ type: String, nullable: true }) category!: string | null;
  @ApiProperty({ enum: ['open', 'awaiting_customer', 'resolved'] }) status!: string;
  @ApiProperty({ type: MessagePageResponse }) messages!: MessagePageResponse;
}
export class StateResponse {
  @ApiProperty() id!: string;
  @ApiProperty() status!: string;
}
export class NoticeResponse {
  @ApiProperty() id!: string;
  @ApiProperty() title!: string;
  @ApiProperty() body!: string;
  @ApiProperty() startsAt!: Date;
  @ApiProperty() expiresAt!: Date;
}
export class AnnouncementResponse extends NoticeResponse {
  @ApiProperty() emailEnabled!: boolean;
  @ApiProperty() version!: number;
  @ApiProperty({ enum: ['draft', 'published', 'canceled', 'archived'] }) status!: string;
  @ApiProperty({ type: String, nullable: true }) publishedAt!: Date | null;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
  @ApiProperty() createdBy!: string;
}
export class AnnouncementPageResponse {
  @ApiProperty({ type: [AnnouncementResponse] }) items!: AnnouncementResponse[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
}
export class NoticePageResponse {
  @ApiProperty({ type: [NoticeResponse] }) items!: NoticeResponse[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
}
export class PreviewResponse {
  @ApiProperty({ type: AnnouncementResponse }) announcement!: AnnouncementResponse;
  @ApiProperty() recipientCount!: number;
  @ApiProperty() previewToken!: string;
  @ApiProperty() emailAvailable!: boolean;
}
