import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Options as PinoHttpOptions } from 'pino-http';
import type { Env } from '../../config/env.schema.js';
import { basePinoOptions } from './pino-base.options.js';
import { resolveRequestId } from './request-id.js';

export const REDACTED_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
];

const UNLOGGED_PATHS = ['/health/live', '/health/ready', '/metrics'];

const PINO_HTTP_STATUS_ERROR_PREFIX = 'failed with status code';

export function buildPinoHttpOptions(
  env: Pick<Env, 'LOG_LEVEL' | 'NODE_ENV'>,
): PinoHttpOptions {
  const base = basePinoOptions(env.LOG_LEVEL);
  return {
    ...base,
    base: { ...base.base, env: env.NODE_ENV },
    redact: { paths: REDACTED_PATHS, censor: '[REDACTED]' },
    genReqId: (req: IncomingMessage, res: ServerResponse) =>
      resolveRequestId(req, res),
    customProps: (req) => ({ requestId: req.id }),
    customLogLevel: (_req, res, error) => {
      if (error !== undefined || res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400) return 'warn';
      return 'info';
    },
    customErrorObject: (_req, _res, error, value: Record<string, unknown>) =>
      error.message.startsWith(PINO_HTTP_STATUS_ERROR_PREFIX)
        ? { ...value, err: undefined }
        : value,
    autoLogging: {
      ignore: (req) => UNLOGGED_PATHS.some((path) => req.url?.startsWith(path)),
    },
  };
}
