import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, Length, Matches } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class IdParam {
  @ApiProperty({ format: 'uuid' }) @IsUUID() id!: string;
}
export class CategoryQuery {
  @ApiPropertyOptional({ enum: ['income', 'expense'] })
  @IsOptional()
  @IsIn(['income', 'expense'])
  type?: 'income' | 'expense';
  @ApiPropertyOptional({ enum: ['true', 'false'] })
  @IsOptional()
  @IsIn(['true', 'false'])
  includeArchived?: string;
}
export class CreateCategoryDto {
  @ApiProperty({ example: 'Food & groceries' }) @IsString() @Length(1, 60) name!: string;
  @ApiProperty({ enum: ['income', 'expense'] }) @IsIn(['income', 'expense']) type!:
    'income' | 'expense';
}
export class PatchCategoryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 60) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() archived?: boolean;
}
export class TransactionQuery {
  @ApiPropertyOptional({ enum: ['income', 'expense'] })
  @IsOptional()
  @IsIn(['income', 'expense'])
  type?: 'income' | 'expense';
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() categoryId?: string;
  @ApiPropertyOptional({
    description: 'Case-insensitive literal substring of the description. Empty means no search.',
  })
  @Transform(({ value }) => (value === '' ? undefined : value))
  @IsOptional()
  @IsString()
  @Length(1, 200)
  q?: string;
  @ApiPropertyOptional({ example: '2026-11-01' }) @IsOptional() @IsString() from?: string;
  @ApiPropertyOptional({ example: '2026-11-30' }) @IsOptional() @IsString() to?: string;
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Matches(/^\d+$/) page?: string;
  @ApiPropertyOptional({ default: 25 }) @IsOptional() @Matches(/^\d+$/) limit?: string;
}
export class CreateTransactionDto {
  @ApiProperty({ enum: ['income', 'expense'] }) @IsIn(['income', 'expense']) type!:
    'income' | 'expense';
  @ApiProperty({ example: '1200.00' }) @IsString() amount!: string;
  @ApiProperty({ example: 'Groceries' })
  @Transform(trim)
  @IsString()
  @Length(1, 200)
  description!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID() categoryId!: string;
  @ApiProperty({ enum: ['M-Pesa', 'Bank', 'Cash', 'Card', 'Other'] })
  @IsIn(['M-Pesa', 'Bank', 'Cash', 'Card', 'Other'])
  method!: string;
  @ApiProperty({ example: '2026-11-30' }) @IsString() date!: string;
}
export class PatchTransactionDto {
  @ApiPropertyOptional({ enum: ['income', 'expense'] })
  @IsOptional()
  @IsIn(['income', 'expense'])
  type?: 'income' | 'expense';
  @ApiPropertyOptional({ example: '1200.00' }) @IsOptional() @IsString() amount?: string;
  @ApiPropertyOptional()
  @Transform(trim)
  @IsOptional()
  @IsString()
  @Length(1, 200)
  description?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() categoryId?: string;
  @ApiPropertyOptional({ enum: ['M-Pesa', 'Bank', 'Cash', 'Card', 'Other'] })
  @IsOptional()
  @IsIn(['M-Pesa', 'Bank', 'Cash', 'Card', 'Other'])
  method?: string;
  @ApiPropertyOptional({ example: '2026-11-30' }) @IsOptional() @IsString() date?: string;
}
export class BudgetQuery {
  @ApiPropertyOptional({ example: '2026-11-01' }) @IsOptional() @IsString() periodMonth?: string;
}
export class CopyBudgetsDto {
  @ApiProperty({ example: '2026-11-01' }) @IsString() periodMonth!: string;
}
export class CreateBudgetDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() categoryId!: string;
  @ApiProperty({ example: '2026-11-01' }) @IsString() periodMonth!: string;
  @ApiProperty({ example: '20000.00' }) @IsString() allocated!: string;
}
export class PatchBudgetDto {
  @ApiProperty({ example: '20000.00' }) @IsString() allocated!: string;
}
export class SummaryQuery {
  @ApiPropertyOptional({ enum: ['month', 'all'] }) @IsOptional() @IsIn(['month', 'all']) period?:
    'month' | 'all';
  @ApiPropertyOptional({ example: '2026-11-01' }) @IsOptional() @IsString() from?: string;
  @ApiPropertyOptional({ example: '2026-11-30' }) @IsOptional() @IsString() to?: string;
}
export class MoneyResponse {
  @ApiProperty({ example: '123.45' }) amount!: string;
}
