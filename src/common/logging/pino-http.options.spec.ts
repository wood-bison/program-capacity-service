import { Writable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pino } from 'pino';
import { describe, expect, it, vi } from 'vitest';
import { buildPinoHttpOptions, REDACTED_PATHS } from './pino-http.options.js';
import { resolveRequestId } from './request-id.js';

function createFakeResponse() {
  return { setHeader: vi.fn() } as unknown as ServerResponse & {
    setHeader: ReturnType<typeof vi.fn>;
  };
}

describe('resolveRequestId', () => {
  it('reuses a safe incoming id and echoes it back', () => {
    const response = createFakeResponse();
    const id = resolveRequestId(
      { headers: { 'x-request-id': 'abc-123' } } as unknown as IncomingMessage,
      response,
    );
    expect(id).toBe('abc-123');
    expect(response.setHeader).toHaveBeenCalledWith('x-request-id', 'abc-123');
  });

  it('replaces an unsafe incoming id', () => {
    const id = resolveRequestId(
      {
        headers: { 'x-request-id': 'bad id\n{"forged":true}' },
      } as unknown as IncomingMessage,
      createFakeResponse(),
    );
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('creates an id when none is sent', () => {
    const id = resolveRequestId(
      { headers: {} } as unknown as IncomingMessage,
      createFakeResponse(),
    );
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('buildPinoHttpOptions', () => {
  it('redacts credentials from logged requests', () => {
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk: Buffer, _encoding, done) {
        lines.push(chunk.toString());
        done();
      },
    });
    const options = buildPinoHttpOptions({
      LOG_LEVEL: 'info',
      NODE_ENV: 'test',
    });
    const logger = pino(
      { redact: options.redact as { paths: string[] }, messageKey: 'msg' },
      sink,
    );

    logger.info(
      {
        req: {
          headers: { authorization: 'Bearer secret-token', cookie: 'sid=1' },
        },
      },
      'request',
    );

    const line = lines.join('');
    expect(line).not.toContain('secret-token');
    expect(line).not.toContain('sid=1');
    expect(line).toContain('[REDACTED]');
    expect(REDACTED_PATHS).toContain('req.headers.authorization');
  });

  it('maps status codes to log levels', () => {
    const { customLogLevel } = buildPinoHttpOptions({
      LOG_LEVEL: 'info',
      NODE_ENV: 'test',
    });
    const levelFor = (status: number, error?: Error) =>
      customLogLevel!(
        {} as IncomingMessage,
        { statusCode: status } as ServerResponse,
        error,
      );
    expect(levelFor(200)).toBe('info');
    expect(levelFor(404)).toBe('warn');
    expect(levelFor(503)).toBe('error');
    expect(levelFor(200, new Error('boom'))).toBe('error');
  });
});
