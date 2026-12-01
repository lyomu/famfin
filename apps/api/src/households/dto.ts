import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const normaliseEmail = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

/** Roles that can be granted by invitation or role change. 'owner' is never grantable (D05). */
export const GRANTABLE_ROLES = ['administrator', 'contributor', 'viewer'] as const;
export type GrantableRole = (typeof GRANTABLE_ROLES)[number];

export class InviteDto {
  @ApiProperty({ example: 'partner@example.com' })
  @Transform(normaliseEmail)
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({ enum: GRANTABLE_ROLES })
  @IsIn(GRANTABLE_ROLES)
  role!: GrantableRole;

  @ApiPropertyOptional({ example: 'Partner' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 60)
  relationship?: string;
}

export class AcceptInvitationDto {
  @ApiProperty()
  @IsString()
  @Length(10, 200)
  token!: string;
}

export class PatchHouseholdDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  name?: string;
}

export class PatchMemberDto {
  @ApiPropertyOptional({ enum: GRANTABLE_ROLES })
  @IsOptional()
  @IsIn(GRANTABLE_ROLES)
  role?: GrantableRole;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 60)
  relationship?: string;

  @ApiPropertyOptional({ example: '15000.00', description: 'Decimal string, KES, max 2 dp' })
  @IsOptional()
  @Matches(/^\d{1,12}(\.\d{1,2})?$/, { message: 'must be a decimal amount with at most 2 places' })
  monthlyContribution?: string;
}

export class IdParam {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  id!: string;
}

export class TransferOwnershipDto {
  @ApiProperty({ format: 'uuid', description: 'An existing active member, not already Owner' })
  @IsUUID()
  toUserId!: string;

  @ApiProperty({ description: 'Current password (reauthentication for a sensitive change)' })
  @IsString()
  @Length(1, 200)
  password!: string;
}

export class CloseHouseholdDto {
  @ApiProperty({ description: 'Current password (reauthentication for a sensitive change)' })
  @IsString()
  @Length(1, 200)
  password!: string;

  @ApiProperty({ description: 'Must exactly match the household name (typed confirmation)' })
  @IsString()
  @Length(1, 100)
  confirmName!: string;
}
