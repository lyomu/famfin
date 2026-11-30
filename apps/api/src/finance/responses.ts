import { ApiProperty } from '@nestjs/swagger';

/**
 * Response schemas for Swagger/OpenAPI. They describe exactly what FinanceService returns.
 * Money is always a decimal STRING with two places; dates are YYYY-MM-DD; timestamps are ISO-8601 UTC.
 */
const money = { type: String, example: '1250.00', description: 'Decimal string, KES, 2 places' };
const ts = { type: String, format: 'date-time' };

export class CategoryResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: 'Food & groceries' }) name!: string;
  @ApiProperty({ enum: ['income', 'expense'] }) type!: string;
  @ApiProperty({ ...ts, nullable: true, description: 'Set when archived' }) archivedAt!:
    string | null;
  @ApiProperty(ts) createdAt!: string;
  @ApiProperty(ts) updatedAt!: string;
}

export class CategoryListResponse {
  @ApiProperty({ type: [CategoryResponse] }) items!: CategoryResponse[];
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() total!: number;
}

export class CreatedByResponse {
  @ApiProperty({ format: 'uuid' }) userId!: string;
  @ApiProperty() name!: string;
}

export class TransactionResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: '2026-11-30' }) date!: string;
  @ApiProperty() description!: string;
  @ApiProperty({ enum: ['income', 'expense'] }) type!: string;
  @ApiProperty({ enum: ['M-Pesa', 'Bank', 'Cash', 'Card', 'Other'] }) method!: string;
  @ApiProperty(money) amount!: string;
  @ApiProperty({ format: 'uuid' }) categoryId!: string;
  @ApiProperty() categoryName!: string;
  @ApiProperty({ type: CreatedByResponse }) createdBy!: CreatedByResponse;
  @ApiProperty(ts) createdAt!: string;
  @ApiProperty(ts) updatedAt!: string;
  @ApiProperty({ description: 'UI hint only; the server re-checks on every write' })
  canEdit!: boolean;
  @ApiProperty() linked!: boolean;
  @ApiProperty({ nullable: true }) source!: {
    type: 'bill_payment' | 'debt_repayment';
    id: string;
  } | null;
}

export class TransactionListResponse {
  @ApiProperty({ type: [TransactionResponse] }) items!: TransactionResponse[];
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() total!: number;
}

export class BudgetResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) categoryId!: string;
  @ApiProperty() categoryName!: string;
  @ApiProperty({ example: '2026-11-01', description: 'First day of the Nairobi calendar month' })
  periodMonth!: string;
  @ApiProperty(money) allocated!: string;
  @ApiProperty({ ...money, description: 'Non-deleted expenses in this category and month' })
  spent!: string;
  @ApiProperty({
    ...money,
    example: '-50.55',
    description: 'allocated - spent; negative when over',
  })
  remaining!: string;
  @ApiProperty({ type: String, example: '62.5', description: 'Percent with one decimal place' })
  percentUsed!: string;
  @ApiProperty() over!: boolean;
}

export class BudgetTotalsResponse {
  @ApiProperty(money) allocated!: string;
  @ApiProperty(money) spent!: string;
  @ApiProperty({ ...money, example: '750.00' }) remaining!: string;
}

export class BudgetListResponse {
  @ApiProperty({ type: [BudgetResponse] }) items!: BudgetResponse[];
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() total!: number;
  @ApiProperty({ type: BudgetTotalsResponse }) totals!: BudgetTotalsResponse;
}

export class SummaryCategoryResponse {
  @ApiProperty({ format: 'uuid' }) categoryId!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: ['income', 'expense'] }) type!: string;
  @ApiProperty(money) total!: string;
}

export class SummaryMonthResponse {
  @ApiProperty({ example: '2026-11' }) month!: string;
  @ApiProperty(money) income!: string;
  @ApiProperty(money) expenses!: string;
}

export class PositionResponse {
  @ApiProperty(money) goalsSaved!: string;
  @ApiProperty(money) goalsTarget!: string;
  @ApiProperty(money) debtOutstanding!: string;
  @ApiProperty(money) billsUnpaidTotal!: string;
  @ApiProperty() billsOverdueCount!: number;
}

export class SummaryResponse {
  @ApiProperty({
    type: String,
    nullable: true,
    example: '2026-11-01',
    description: 'null for period=all',
  })
  from!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    example: '2026-11-30',
    description: 'null for period=all',
  })
  to!: string | null;
  @ApiProperty(money) income!: string;
  @ApiProperty(money) expenses!: string;
  @ApiProperty({
    ...money,
    example: '73.70',
    description: 'income - expenses (not a cash balance)',
  })
  net!: string;
  @ApiProperty({ type: [SummaryCategoryResponse] }) byCategory!: SummaryCategoryResponse[];
  @ApiProperty({
    type: [SummaryMonthResponse],
    description: 'Always the last six Nairobi calendar months ending with the current one',
  })
  monthly!: SummaryMonthResponse[];
  @ApiProperty({ type: () => PositionResponse }) position!: PositionResponse;
}

export class ErrorResponse {
  @ApiProperty({ example: 'validation_failed' }) code!: string;
  @ApiProperty() message!: string;
  @ApiProperty({ required: false }) requestId?: string;
  @ApiProperty({ required: false, type: [Object], description: '[{ field, message }]' })
  fieldErrors?: { field: string; message: string }[];
}
