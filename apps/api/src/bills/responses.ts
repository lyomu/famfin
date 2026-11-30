import { ApiProperty } from '@nestjs/swagger';
export class BillResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ format: 'uuid' }) categoryId!: string;
  @ApiProperty() categoryName!: string;
  @ApiProperty({ example: '25000.00' }) amount!: string;
  @ApiProperty() dueDate!: string;
  @ApiProperty({ enum: ['upcoming', 'overdue', 'paid'] }) status!: string;
  @ApiProperty({ nullable: true }) paidDate!: string | null;
  @ApiProperty({ nullable: true }) paymentId!: string | null;
  @ApiProperty() archived!: boolean;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}
export class BillList {
  @ApiProperty({ type: [BillResponse] }) items!: BillResponse[];
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() total!: number;
}
export class PaymentResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) billId!: string;
  @ApiProperty() amount!: string;
  @ApiProperty() paidDate!: string;
  @ApiProperty() method!: string;
  @ApiProperty({ format: 'uuid' }) transactionId!: string;
  @ApiProperty() actor!: object;
  @ApiProperty() reversed!: boolean;
  @ApiProperty({ nullable: true }) reversedAt!: string | null;
  @ApiProperty({ nullable: true }) reversalReason!: string | null;
  @ApiProperty() createdAt!: string;
}
export class PaymentList {
  @ApiProperty({ type: [PaymentResponse] }) items!: PaymentResponse[];
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() total!: number;
}
export class PayResult {
  @ApiProperty({ type: BillResponse }) bill!: BillResponse;
  @ApiProperty({ type: PaymentResponse }) payment!: PaymentResponse;
}
