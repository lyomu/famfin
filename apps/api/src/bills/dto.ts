import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, Length, Matches } from 'class-validator';
export class BillQuery {
  @ApiPropertyOptional({ enum: ['upcoming', 'overdue', 'paid'] })
  @IsOptional()
  @IsIn(['upcoming', 'overdue', 'paid'])
  status?: 'upcoming' | 'overdue' | 'paid';
  @ApiPropertyOptional() @IsOptional() @IsString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() to?: string;
  @ApiPropertyOptional({ enum: ['true', 'false'] })
  @IsOptional()
  @Matches(/^(true|false)$/)
  includeArchived?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^\d+$/) page?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^\d+$/) limit?: string;
}
export class CreateBillDto {
  @ApiProperty({ example: 'House rent' }) @IsString() @Length(1, 100) name!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID() categoryId!: string;
  @ApiProperty({ example: '25000.00' }) @IsString() amount!: string;
  @ApiProperty({ example: '2026-12-01' }) @IsString() dueDate!: string;
}
export class PatchBillDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 100) name?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() categoryId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() amount?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() dueDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() archived?: boolean;
}
export class PayBillDto {
  @ApiProperty({ enum: ['M-Pesa', 'Bank', 'Cash', 'Card', 'Other'] })
  @IsIn(['M-Pesa', 'Bank', 'Cash', 'Card', 'Other'])
  method!: string;
  @ApiPropertyOptional({ example: '2026-11-30' }) @IsOptional() @IsString() paidDate?: string;
}
export class ReverseDto {
  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @Length(1, 200)
  reason?: string;
}
