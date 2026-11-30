import { applyDecorators } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { ErrorResponse } from '../finance/responses.js';

export const Errors = (...extra: [number, string][]) =>
  applyDecorators(
    ApiResponse({ status: 400, description: 'validation_failed', type: ErrorResponse }),
    ApiResponse({ status: 401, description: 'unauthenticated', type: ErrorResponse }),
    ApiResponse({ status: 402, description: 'subscription_restricted', type: ErrorResponse }),
    ApiResponse({
      status: 403,
      description: 'forbidden / not_a_member / no_active_household',
      type: ErrorResponse,
    }),
    ...extra.map(([status, description]) =>
      ApiResponse({ status, description, type: ErrorResponse }),
    ),
  );
