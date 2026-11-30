import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, Length, Matches } from 'class-validator';
export class DebtQuery {
  @ApiPropertyOptional({ enum: ['true', 'false'] })
  @IsOptional()
  @Matches(/^(true|false)$/)
  includeArchived?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^\d+$/) page?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^\d+$/) limit?: string;
}
export class CreateDebtDto {
  @ApiProperty({ example: 'SACCO loan' }) @IsString() @Length(1, 100) name!: string;
  @ApiProperty({ example: '180000.00' }) @IsString() original!: string;
  @ApiPropertyOptional({ example: '95000.00' }) @IsOptional() @IsString() balance?: string;
  @ApiProperty({ example: '12000.00' }) @IsString() monthlyPayment!: string;
  @ApiProperty({ example: '2027-06-30' }) @IsString() dueDate!: string;
}
export class PatchDebtDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 100) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() monthlyPayment?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() dueDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() archived?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() original?: string;
  @ApiPropertyOptional({ description: 'Opening balance only; editable before any repayment' })
  @IsOptional()
  @IsString()
  balance?: string;
}
export class RepayDto {
  @ApiProperty({ example: '1000.00' }) @IsString() amount!: string;
  @ApiPropertyOptional({ example: '2026-11-30' }) @IsOptional() @IsString() date?: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID() categoryId!: string;
  @ApiProperty({ enum: ['M-Pesa', 'Bank', 'Cash', 'Card', 'Other'] })
  @IsIn(['M-Pesa', 'Bank', 'Cash', 'Card', 'Other'])
  method!: string;
}
export class ReverseDto {
  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @Length(1, 200)
  reason?: string;
}
