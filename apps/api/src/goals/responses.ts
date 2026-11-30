import { ApiProperty } from '@nestjs/swagger';
export class GoalResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ example: '100000.00' }) target!: string;
  @ApiProperty({ nullable: true }) targetDate!: string | null;
  @ApiProperty({ example: '0.00' }) openingSaved!: string;
  @ApiProperty({ example: '35000.00' }) saved!: string;
  @ApiProperty({ example: '65000.00' }) remaining!: string;
  @ApiProperty({ example: '35.0' }) percentSaved!: string;
  @ApiProperty() archived!: boolean;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}
export class GoalTotals {
  @ApiProperty() saved!: string;
  @ApiProperty() target!: string;
}
export class GoalList {
  @ApiProperty({ type: [GoalResponse] }) items!: GoalResponse[];
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() total!: number;
  @ApiProperty({ type: GoalTotals }) totals!: GoalTotals;
}
export class ContributionResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) goalId!: string;
  @ApiProperty() amount!: string;
  @ApiProperty() date!: string;
  @ApiProperty() actor!: object;
  @ApiProperty() reversed!: boolean;
  @ApiProperty({ nullable: true }) reversedAt!: string | null;
  @ApiProperty({ nullable: true }) reversalReason!: string | null;
  @ApiProperty() createdAt!: string;
}
export class ContributionList {
  @ApiProperty({ type: [ContributionResponse] }) items!: ContributionResponse[];
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() total!: number;
}
