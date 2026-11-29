import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { ApiErrorBody } from '@habitloop/contracts';
import { requestContext } from '../logging/request-context.js';
import type { JsonLogger } from '../logging/logger.js';

const PG_UNIQUE_VIOLATION = '23505';
const PG_FK_VIOLATION = '23503';
const PG_INVALID_TEXT = '22P02';
/** invalid_datetime_format / datetime_field_overflow (e.g. `2026-13-45`) */
const PG_BAD_DATETIME = new Set(['22007', '22008']);

interface PgLikeError {
  code?: string;
  detail?: string;
  driverError?: { code?: string; detail?: string };
}

/**
 * `instanceof HttpException` is not enough: if `@nestjs/common` is ever loaded twice (e.g. a duplicate install,
 * or Windows drive-letter casing producing two ESM module URLs for the same file), the classes differ.
 * Recognise HTTP exceptions by shape as well.
 */
function isHttpException(e: unknown): e is HttpException {
  if (e instanceof HttpException) return true;
  return typeof e === 'object' && e !== null && typeof (e as HttpException).getStatus === 'function' && typeof (e as HttpException).getResponse === 'function';
}

function statusText(status: number): string {
  const name = HttpStatus[status];
  if (!name) return 'Error';
  return name
    .toLowerCase()
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

/**
 * Converts every error into the uniform HabitLoop error body:
 * `{ statusCode, error, message, requestId, path, timestamp }`.
 * Database constraint errors are mapped to 409/400 instead of leaking as 500s.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(private readonly logger: JsonLogger) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') throw exception;
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();

    let status: number = HttpStatus.INTERNAL_SERVER_ERROR;
    let message: string | string[] = 'Internal server error';
    let error = statusText(status);

    if (isHttpException(exception)) {
      status = exception.getStatus();
      const body = exception.getResponse();
      error = statusText(status);
      if (typeof body === 'string') message = body;
      else if (body && typeof body === 'object') {
        const b = body as { message?: string | string[]; error?: string };
        message = b.message ?? exception.message;
        if (b.error && typeof b.error === 'string' && status !== HttpStatus.BAD_REQUEST) error = b.error;
      }
    } else {
      const pg = exception as PgLikeError;
      const code = pg?.code ?? pg?.driverError?.code;
      if (code === PG_UNIQUE_VIOLATION) {
        status = HttpStatus.CONFLICT;
        error = 'Conflict';
        message = 'A resource with the same unique key already exists';
      } else if (code === PG_FK_VIOLATION) {
        status = HttpStatus.BAD_REQUEST;
        error = 'Bad Request';
        message = 'Referenced resource does not exist';
      } else if (code === PG_INVALID_TEXT) {
        status = HttpStatus.BAD_REQUEST;
        error = 'Bad Request';
        message = 'Malformed identifier';
      } else if (code && PG_BAD_DATETIME.has(code)) {
        status = HttpStatus.BAD_REQUEST;
        error = 'Bad Request';
        message = 'Invalid date or time value';
      }
    }

    const requestId = requestContext.get()?.requestId;
    if (status >= 500) {
      this.logger.failure(`Unhandled error on ${req.method} ${req.originalUrl}`, exception, { status });
    } else if (status === 401 || status === 403) {
      this.logger.event('auth.denied', { status, method: req.method, path: req.originalUrl, reason: message }, 'warn');
    }

    if (res.headersSent) return;
    const body: ApiErrorBody = {
      statusCode: status,
      error,
      message,
      requestId,
      path: req.originalUrl,
      timestamp: new Date().toISOString(),
    };
    res.status(status).json(body);
  }
}
