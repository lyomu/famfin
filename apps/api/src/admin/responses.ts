import { ApiProperty } from '@nestjs/swagger';
import type {
  AdminCell,
  AdminTable,
  AdminDetail,
  AdminOverview,
  AdminProfile,
} from '@famfin/contracts';
const rowSchema = {
  type: 'object' as const,
  additionalProperties: {
    nullable: true,
    oneOf: [{ type: 'string' as const }, { type: 'number' as const }, { type: 'boolean' as const }],
  },
};
export class AdminColumnResponse {
  @ApiProperty() key!: string;
  @ApiProperty() label!: string;
}
export class AdminTableResponse implements AdminTable {
  @ApiProperty() title!: string;
  @ApiProperty({ type: [AdminColumnResponse] }) columns!: AdminColumnResponse[];
  @ApiProperty({ type: 'array', items: rowSchema }) items!: Record<string, AdminCell>[];
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() total!: number;
}
export class AdminDetailResponse implements AdminDetail {
  @ApiProperty(rowSchema) record!: Record<string, AdminCell>;
  @ApiProperty({ type: [AdminTableResponse] }) related!: AdminTable[];
}
class SubscriptionStateResponse {
  @ApiProperty() status!: string;
  @ApiProperty() count!: number;
}
export class AdminOverviewResponse implements AdminOverview {
  @ApiProperty() users!: number;
  @ApiProperty() households!: number;
  @ApiProperty() disabledUsers!: number;
  @ApiProperty() suspendedHouseholds!: number;
  @ApiProperty() pendingPrivacyRequests!: number;
  @ApiProperty() failedEmails!: number;
  @ApiProperty() paymentIssues!: number;
  @ApiProperty() pendingEmails!: number;
  @ApiProperty({ type: String, nullable: true }) oldestPendingEmailAt!: string | null;
  @ApiProperty() newUsers!: number;
  @ApiProperty() newHouseholds!: number;
  @ApiProperty({ type: [Number] }) usersTrend!: number[];
  @ApiProperty({ type: [Number] }) householdsTrend!: number[];
  @ApiProperty({ type: 'array', items: { type: 'object' } })
  collectionsDaily!: { date: string; amount: string }[];
  @ApiProperty() collections30!: string;
  @ApiProperty() collectionsPrevious30!: string;
  @ApiProperty({ type: Number, nullable: true }) collectionRate!: number | null;
  @ApiProperty({
    description: 'Decimal KES string; all currently supported providers are test/sandbox.',
  })
  testCollections!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Unavailable until separately approved live billing exists.',
  })
  liveCollections!: null;
  @ApiProperty({ type: [SubscriptionStateResponse] }) subscriptionStates!: {
    status: string;
    count: number;
  }[];
}
export class AdminProfileResponse implements AdminProfile {
  @ApiProperty() id!: string;
  @ApiProperty() fullName!: string;
  @ApiProperty() email!: string;
  @ApiProperty({ enum: ['platform_owner'] }) role!: 'platform_owner';
}
export class AdminChallengeResponse {
  @ApiProperty({ format: 'uuid' }) challengeId!: string;
}
export class AdminTokenResponse {
  @ApiProperty({
    description: '15-minute access token; admin refresh token is an HttpOnly cookie only.',
  })
  accessToken!: string;
}
export class AdminActionResponse {
  @ApiProperty({ enum: ['accepted'] }) status!: 'accepted';
}
