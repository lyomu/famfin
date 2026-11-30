import { ApiError } from './errors.js';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, Matches } from 'class-validator';
export const SHARED_WRITE_ROLES = ['owner', 'administrator'] as const;
export const missing = () => new ApiError(404, 'not_found', 'Record not found.');
export const archived = () => new ApiError(422, 'archived', 'This record is archived.');
export const hasHistory = () =>
  new ApiError(409, 'has_history', 'Archive this record because it has history.');
export function pageLimit(page?: string, limit?: string) {
  const p = page ? Number.parseInt(page, 10) : 1,
    l = limit ? Number.parseInt(limit, 10) : 25;
  if (!Number.isSafeInteger(p) || p < 1 || !Number.isSafeInteger(l) || l < 1 || l > 100)
    throw new ApiError(400, 'validation_failed', 'Invalid pagination.');
  return { page: p, limit: l };
}
export class PageQuery {
  @ApiPropertyOptional() @IsOptional() @Matches(/^\d+$/) page?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^\d+$/) limit?: string;
}
