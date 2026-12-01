import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, Matches } from 'class-validator';

export class SubscribeDto {
  @ApiProperty({ enum: ['monthly', 'annual'] }) @IsIn(['monthly', 'annual']) planCode!:
    'monthly' | 'annual';
  @ApiProperty({ example: '0712345678' }) @IsString() phone!: string;
}
export class RenewalDto {
  @ApiProperty() @IsBoolean() optIn!: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() phone?: string;
}
export class CancelDto {
  @ApiProperty() @IsBoolean() cancelAtPeriodEnd!: boolean;
}
export class PaymentParam {
  @ApiProperty({ format: 'uuid' }) @IsUUID() id!: string;
}
export class InvoiceQuery {
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Matches(/^\d+$/) page?: string;
  @ApiPropertyOptional({ default: 25 }) @IsOptional() @Matches(/^\d+$/) limit?: string;
}

export class PlanResponse {
  @ApiProperty({ enum: ['monthly', 'annual'] }) code!: string;
  @ApiProperty({ example: '299.00' }) amount!: string;
  @ApiProperty({ example: 'KES' }) currency!: string;
  @ApiProperty({ example: 30 }) periodDays!: number;
}
export class EntitlementResponse {
  @ApiProperty({ enum: ['trialing', 'active', 'past_due', 'expired', 'canceled'] }) status!: string;
  @ApiProperty() trialEndsAt!: string;
  @ApiProperty({ nullable: true }) currentPeriodEnd!: string | null;
  @ApiProperty({ nullable: true }) graceEndsAt!: string | null;
  @ApiProperty({ nullable: true }) planCode!: string | null;
  @ApiProperty() cancelAtPeriodEnd!: boolean;
}
export class BillingStatusResponse {
  @ApiProperty() role!: string;
  @ApiProperty() canManageBilling!: boolean;
  @ApiProperty({ type: EntitlementResponse, nullable: true })
  entitlement!: EntitlementResponse | null;
  @ApiProperty() renewalOptIn!: boolean;
  @ApiProperty({ nullable: true }) billingPhoneMasked!: string | null;
  @ApiProperty({ nullable: true, format: 'uuid' }) pendingPaymentId!: string | null;
  @ApiProperty({ enum: ['none', 'fake', 'sandbox'] }) providerMode!: string;
}
export class PaymentResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) invoiceId!: string;
  @ApiProperty() status!: string;
  @ApiProperty() msisdnMasked!: string;
  @ApiProperty() initiatedAt!: string;
  @ApiProperty({ nullable: true }) completedAt!: string | null;
}
export class InvoiceAttemptResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() status!: string;
  @ApiProperty() msisdnMasked!: string;
  @ApiProperty() initiatedAt!: string;
  @ApiProperty({ nullable: true }) completedAt!: string | null;
  @ApiProperty({ nullable: true }) receiptMasked!: string | null;
}
export class InvoiceResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() planCode!: string;
  @ApiProperty({ example: '299.00' }) amount!: string;
  @ApiProperty({ example: 'KES' }) currency!: string;
  @ApiProperty() status!: string;
  @ApiProperty({ nullable: true }) periodStart!: string | null;
  @ApiProperty({ nullable: true }) periodEnd!: string | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ type: [InvoiceAttemptResponse] }) attempts!: InvoiceAttemptResponse[];
}
export class InvoiceListResponse {
  @ApiProperty({ type: [InvoiceResponse] }) items!: InvoiceResponse[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
}
export class CallbackResponse {
  @ApiProperty() accepted!: boolean;
}
