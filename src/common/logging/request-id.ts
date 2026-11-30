import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Request } from 'express';

export const REQUEST_ID_HEADER = 'x-request-id';

const SAFE_REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/;

export type RequestWithId = Request & { id?: unknown };

export function requestIdOf(req: { id?: unknown }): string | undefined {
  return typeof req.id === 'string' ? req.id : undefined;
}

export function ensureRequestId(
  req: IncomingMessage & { id?: unknown },
  res: ServerResponse,
): string {
  const existing = requestIdOf(req);
  if (existing !== undefined) return existing;
  const id = resolveRequestId(req, res);
  req.id = id;
  return id;
}

export function resolveRequestId(
  req: IncomingMessage,
  res: ServerResponse,
): string {
  const incoming = req.headers[REQUEST_ID_HEADER];
  const candidate = Array.isArray(incoming) ? incoming[0] : incoming;
  const id =
    candidate !== undefined && SAFE_REQUEST_ID.test(candidate)
      ? candidate
      : randomUUID();
  res.setHeader(REQUEST_ID_HEADER, id);
  return id;
}
