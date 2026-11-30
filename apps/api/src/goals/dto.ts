import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, Length, Matches } from 'class-validator';

export class GoalQuery {
  @ApiPropertyOptional({ enum: ['true', 'false'] })
  @IsOptional()
  @Matches(/^(true|false)$/)
  includeArchived?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^\d+$/) page?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^\d+$/) limit?: string;
}
export class CreateGoalDto {
  @ApiProperty({ example: 'Emergency fund' }) @IsString() @Length(1, 100) name!: string;
  @ApiProperty({ example: '100000.00' }) @IsString() target!: string;
  @ApiPropertyOptional({ example: '2027-06-30' }) @IsOptional() @IsString() targetDate?: string;
  @ApiPropertyOptional({ example: '35000.00' }) @IsOptional() @IsString() alreadySaved?: string;
}
export class PatchGoalDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 100) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() target?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() targetDate?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() archived?: boolean;
}
export class ContributeDto {
  @ApiProperty({ example: '5000.00' }) @IsString() amount!: string;
  @ApiPropertyOptional({ example: '2026-11-30' }) @IsOptional() @IsString() date?: string;
}
export class ReverseDto {
  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @Length(1, 200)
  reason?: string;
}
