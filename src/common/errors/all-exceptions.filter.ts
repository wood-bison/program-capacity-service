import {
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { ensureRequestId, type RequestWithId } from '../logging/request-id.js';
import { isTemporaryDatabaseError } from './database.errors.js';
import { DomainError, type DomainErrorKind } from './domain-error.js';
import type { ErrorResponseBody } from './error-response.js';

const STATUS_BY_KIND: Record<DomainErrorKind, number> = {
  validation: HttpStatus.UNPROCESSABLE_ENTITY,
  conflict: HttpStatus.CONFLICT,
  not_found: HttpStatus.NOT_FOUND,
  unavailable: HttpStatus.SERVICE_UNAVAILABLE,
};

interface MappedError {
  status: number;
  code: string;
  message: string;
  details: Record<string, unknown>;
}

const INTERNAL_ERROR: MappedError = {
  status: HttpStatus.INTERNAL_SERVER_ERROR,
  code: 'INTERNAL_ERROR',
  message: 'Internal server error',
  details: {},
};

const SERVICE_UNAVAILABLE: MappedError = {
  status: HttpStatus.SERVICE_UNAVAILABLE,
  code: 'SERVICE_UNAVAILABLE',
  message: 'The service is temporarily unavailable, retry later',
  details: {},
};

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('HttpErrors');

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') throw exception;
    const http = host.switchToHttp();
    const req = http.getRequest<RequestWithId>();
    const res = http.getResponse<Response>();

    if (
      exception instanceof HttpException &&
      isHealthCheckBody(exception.getResponse())
    ) {
      res.status(exception.getStatus()).json(exception.getResponse());
      return;
    }

    const mapped = this.mapException(exception);
    const requestId = ensureRequestId(req, res);
    if (mapped.status >= 500) {
      this.logServerError(exception, mapped, req, requestId);
    }
    setErrorHeaders(res, mapped.status);
    const body: ErrorResponseBody = {
      code: mapped.code,
      message: mapped.message,
      details: mapped.details,
      requestId,
    };
    res.status(mapped.status).json(body);
  }

  private logServerError(
    exception: unknown,
    mapped: MappedError,
    req: RequestWithId,
    requestId: string | undefined,
  ): void {
    this.logger.error(
      {
        err: exception,
        code: mapped.code,
        method: req.method,
        url: req.url,
        requestId,
      },
      'request failed',
    );
  }

  private mapException(exception: unknown): MappedError {
    if (exception instanceof DomainError) {
      return {
        status: STATUS_BY_KIND[exception.kind],
        code: exception.code,
        message: exception.message,
        details: exception.details,
      };
    }
    if (exception instanceof HttpException) return mapHttpException(exception);
    const bodyParserError = mapBodyParserError(exception);
    if (bodyParserError !== undefined) return bodyParserError;

    if (isTemporaryDatabaseError(exception)) return SERVICE_UNAVAILABLE;
    return INTERNAL_ERROR;
  }
}

function setErrorHeaders(res: Response, status: number): void {
  if (status === HttpStatus.UNAUTHORIZED) {
    res.setHeader('WWW-Authenticate', 'Bearer');
  }
  if (status === HttpStatus.SERVICE_UNAVAILABLE) {
    res.setHeader('Retry-After', '1');
  }
}

function clientErrorCode(status: number): string {
  if (status === HttpStatus.UNPROCESSABLE_ENTITY) return 'VALIDATION_FAILED';
  const name: unknown = HttpStatus[status];
  return typeof name === 'string' ? name : 'HTTP_ERROR';
}

function mapHttpException(exception: HttpException): MappedError {
  const bodyParserError = mapBodyParserError(exception.cause);
  if (bodyParserError !== undefined) return bodyParserError;
  const status = exception.getStatus();
  const isServerError = status >= 500;
  return {
    status,
    code: isServerError ? INTERNAL_ERROR.code : clientErrorCode(status),
    message: isServerError ? INTERNAL_ERROR.message : messageOf(exception),
    details: {},
  };
}

const healthCheckBodySchema = z.object({
  status: z.literal('error'),
  details: z.record(z.string(), z.unknown()),
});

function isHealthCheckBody(body: unknown): boolean {
  return healthCheckBodySchema.safeParse(body).success;
}

const messageBodySchema = z.object({ message: z.string() });

function messageOf(exception: HttpException): string {
  const response = exception.getResponse();
  if (typeof response === 'string') return response;
  return (
    messageBodySchema.safeParse(response).data?.message ?? exception.message
  );
}

const BODY_PARSER_ERRORS = {
  'entity.parse.failed': {
    status: HttpStatus.BAD_REQUEST,
    code: 'MALFORMED_JSON',
    message: 'Request body is not valid JSON',
    details: {},
  },
  'entity.too.large': {
    status: HttpStatus.PAYLOAD_TOO_LARGE,
    code: 'PAYLOAD_TOO_LARGE',
    message: 'Request body is too large',
    details: {},
  },
} as const satisfies Record<string, MappedError>;

const bodyParserErrorSchema = z.object({
  type: z.enum(
    Object.keys(BODY_PARSER_ERRORS) as [keyof typeof BODY_PARSER_ERRORS],
  ),
});

function mapBodyParserError(exception: unknown): MappedError | undefined {
  const parsed = bodyParserErrorSchema.safeParse(exception);
  return parsed.success ? BODY_PARSER_ERRORS[parsed.data.type] : undefined;
}
