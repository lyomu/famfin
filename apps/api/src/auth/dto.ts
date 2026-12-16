import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

const normaliseEmail = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class EmailDto {
  @ApiProperty({ example: 'jane@example.com' })
  @Transform(normaliseEmail)
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

export class SignupDto extends EmailDto {
  @ApiProperty({ minLength: 10, maxLength: 128 })
  @IsString()
  @MinLength(10)
  @MaxLength(128)
  password!: string;

  @ApiProperty({ example: 'Jane Nalianya' })
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  fullName!: string;

  @ApiPropertyOptional({
    example: 'Nalianya household',
    description:
      'Required unless inviteToken is supplied (invitees join an existing household, D03).',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  householdName?: string;

  @ApiPropertyOptional({ description: 'Invitation token from the invitation email.' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  inviteToken?: string;
}

export class ChallengeResponse {
  @ApiProperty({ format: 'uuid' }) challengeId!: string;
  @ApiProperty({ enum: ['signup', 'login', 'password_reset'] }) purpose!: string;
  @ApiPropertyOptional() verificationRequired?: boolean;
}

export class VerifyOtpDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  challengeId!: string;

  @ApiProperty({ example: '123456' })
  @Matches(/^\d{6}$/, { message: 'code must be 6 digits' })
  code!: string;
}

export class ResendOtpDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  challengeId!: string;
}

export class LoginDto extends EmailDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string;
}

export class ResetPasswordDto extends VerifyOtpDto {
  @ApiProperty({ minLength: 10, maxLength: 128 })
  @IsString()
  @MinLength(10)
  @MaxLength(128)
  newPassword!: string;
}

export class ChangePasswordDto {
  @ApiProperty()
  @IsString()
  @MaxLength(128)
  currentPassword!: string;

  @ApiProperty({ minLength: 10, maxLength: 128 })
  @IsString()
  @MinLength(10)
  @MaxLength(128)
  newPassword!: string;
}

export class SessionResponse {
  @ApiProperty({ enum: ['authenticated'] }) status!: 'authenticated';
  @ApiProperty() accessToken!: string;
  @ApiProperty({ description: 'seconds' }) expiresIn!: number;
  @ApiProperty({ format: 'uuid', nullable: true }) activeHouseholdId!: string | null;
}
