import type { NextFunction, Response } from 'express';
import type { ErrorResponseBody } from '../common/errors/error-response.js';
import {
  ensureRequestId,
  type RequestWithId,
} from '../common/logging/request-id.js';
import {
  extractBasicPassword,
  extractBearerToken,
} from './authorization-header.js';
import type { TokenVerifier } from './token-verifier.service.js';

export function docsTokenHandler(req: RequestWithId, res: Response): void {
  const header = req.headers.authorization;
  const token = extractBearerToken(header) ?? extractBasicPassword(header);
  res.setHeader('Cache-Control', 'no-store').type('text/plain').send(token);
}

export function docsAuthMiddleware(verifier: TokenVerifier) {
  return (req: RequestWithId, res: Response, next: NextFunction): void => {
    const header = req.headers.authorization;
    const token = extractBearerToken(header) ?? extractBasicPassword(header);
    const rejectUnauthorized = (): void => {
      const body: ErrorResponseBody = {
        code: 'UNAUTHORIZED',
        message:
          'A valid token is required (Basic auth: any user, token as password)',
        details: {},
        requestId: ensureRequestId(req, res),
      };
      res
        .status(401)
        .setHeader(
          'WWW-Authenticate',
          'Basic realm="api-docs", charset="UTF-8"',
        )
        .json(body);
    };
    if (token === undefined) {
      rejectUnauthorized();
      return;
    }
    verifier
      .isValid(token)
      .then(
        (isValid) => (isValid ? next() : rejectUnauthorized()),
        rejectUnauthorized,
      );
  };
}
