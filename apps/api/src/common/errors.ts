import { Catch, HttpException, Logger } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import type { Request, Response } from 'express';

export interface FieldError {
  field: string;
  message: string;
}

/** Standard error: { code, message, requestId, fieldErrors? } (docs/03). */
export class ApiError extends HttpException {
  constructor(
    status: number,
    readonly code: string,
    message: string,
    readonly fieldErrors?: FieldError[],
  ) {
    super({ code, message }, status);
  }
}

const statusCodes: Record<number, string> = {
  400: 'bad_request',
  401: 'unauthenticated',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  402: 'payment_required',
  422: 'unprocessable',
  429: 'rate_limited',
};

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errors');

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    const req = http.getRequest<Request & { id?: string }>();
    const requestId = req.id;

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const raw = exception.getResponse();
      // Health readiness returns its own dependency report on 503.
      if (typeof raw === 'object' && raw !== null && 'dependencies' in raw) {
        res.status(status).json(raw);
        return;
      }
      if (exception instanceof ApiError) {
        res.status(status).json({
          code: exception.code,
          message: exception.message,
          requestId,
          ...(exception.fieldErrors ? { fieldErrors: exception.fieldErrors } : {}),
        });
        return;
      }
      const message =
        typeof raw === 'object' && raw !== null && 'message' in raw
          ? String((raw as { message: unknown }).message)
          : exception.message;
      res.status(status).json({ code: statusCodes[status] ?? 'error', message, requestId });
      return;
    }
    // Never leak internals; details go to logs only (no request bodies).
    this.logger.error(
      `Unhandled error on ${req.method} ${req.path} [${requestId}]: ${(exception as Error)?.name}`,
    );
    res.status(500).json({ code: 'internal_error', message: 'Something went wrong.', requestId });
  }
}
