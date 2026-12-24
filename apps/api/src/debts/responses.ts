import { ApiProperty } from '@nestjs/swagger';
export class DebtResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ example: '180000.00' }) original!: string;
  @ApiProperty() openingBalance!: string;
  @ApiProperty() balance!: string;
  @ApiProperty() paid!: string;
  @ApiProperty() monthlyPayment!: string;
  @ApiProperty() dueDate!: string;
  @ApiProperty({ enum: ['active', 'paid_off'] }) status!: string;
  @ApiProperty() archived!: boolean;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}
export class DebtTotals {
  @ApiProperty() outstanding!: string;
  @ApiProperty() monthlyObligations!: string;
  @ApiProperty() repaid!: string;
  @ApiProperty() overdueCount!: number;
  @ApiProperty({ nullable: true }) nextDue!: string | null;
}
export class DebtList {
  @ApiProperty({ type: [DebtResponse] }) items!: DebtResponse[];
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() total!: number;
  @ApiProperty({ type: DebtTotals }) totals!: DebtTotals;
}
export class RepaymentResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) debtId!: string;
  @ApiProperty() amount!: string;
  @ApiProperty() date!: string;
  @ApiProperty() method!: string;
  @ApiProperty({ format: 'uuid' }) transactionId!: string;
  @ApiProperty() categoryName!: string;
  @ApiProperty() actor!: object;
  @ApiProperty() reversed!: boolean;
  @ApiProperty({ nullable: true }) reversedAt!: string | null;
  @ApiProperty({ nullable: true }) reversalReason!: string | null;
  @ApiProperty() createdAt!: string;
}
export class RepaymentList {
  @ApiProperty({ type: [RepaymentResponse] }) items!: RepaymentResponse[];
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() total!: number;
}
