import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength } from 'class-validator';
import { ApiError } from '../common/errors.js';

export const AVATAR_MAX_BYTES = 65_536;

export class AvatarDto {
  @ApiProperty({ description: 'data:image/jpeg or data:image/png URL, at most 64 KB decoded' })
  @IsString()
  @MaxLength(90_000)
  dataUrl!: string;
}

const SIGNATURES = {
  'image/jpeg': [0xff, 0xd8, 0xff],
  'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
} as const;

/** Trusts neither the declared type nor the length: the bytes must start like that image type. */
export function parseAvatar(dataUrl: string): {
  mime: keyof typeof SIGNATURES;
  data: Uint8Array<ArrayBuffer>;
} {
  const match = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  const mime = match?.[1] as keyof typeof SIGNATURES | undefined;
  const data = new Uint8Array(Buffer.from(match?.[2] ?? '', 'base64'));
  if (!mime || !SIGNATURES[mime].every((byte, i) => data[i] === byte))
    throw new ApiError(422, 'invalid_image', 'Choose a JPEG or PNG image.');
  if (data.length > AVATAR_MAX_BYTES)
    throw new ApiError(422, 'image_too_large', 'The photo is too large.');
  return { mime, data };
}

export function avatarDataUrl(row: { mime: string; data: Uint8Array }): string {
  return `data:${row.mime};base64,${Buffer.from(row.data).toString('base64')}`;
}
