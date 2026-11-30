import { Body, Controller, Get, Module, Post } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { DomainError } from '../src/common/errors/domain-error.js';
import { authHeader } from './support/auth.js';
import { createTestApp } from './support/test-app.js';

const probeSchema = z.strictObject({
  amount: z.string(),
  currency: z.string().length(3),
});

@Controller('__probe')
class ProbeController {
  @Post('validate')
  echoValidatedBody(
    @Body({ schema: probeSchema }) body: z.infer<typeof probeSchema>,
  ) {
    return body;
  }

  @Get('domain')
  throwDomainError() {
    throw new DomainError(
      'INSUFFICIENT_CAPACITY',
      'conflict',
      'Not enough capacity',
      {
        available: '100.00',
      },
    );
  }

  @Get('crash')
  throwUnexpectedError() {
    throw new Error('secret internal detail');
  }

  @Get('db-down')
  throwDatabaseUnavailable() {
    throw Object.assign(new Error('Failed query'), {
      cause: Object.assign(new Error('connect ECONNREFUSED'), {
        code: 'ECONNREFUSED',
      }),
    });
  }
}

@Module({ controllers: [ProbeController] })
class ProbeModule {}

describe('error responses', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp({ imports: [ProbeModule] });
  });

  afterAll(async () => {
    await app.close();
  });

  it('maps a DomainError to its status and code', async () => {
    const response = await request(app.getHttpServer())
      .get('/__probe/domain')
      .set(authHeader())
      .set('x-request-id', 'r-1');
    expect(response.status).toBe(409);
    expect(response.body).toEqual({
      code: 'INSUFFICIENT_CAPACITY',
      message: 'Not enough capacity',
      details: { available: '100.00' },
      requestId: 'r-1',
    });
  });

  it('returns 422 VALIDATION_FAILED with issues and rejects unknown fields', async () => {
    const response = await request(app.getHttpServer())
      .post('/__probe/validate')
      .set(authHeader())
      .send({ amount: 10, currency: 'USD', extra: true });
    expect(response.status).toBe(422);
    expect(response.body.code).toBe('VALIDATION_FAILED');
    const paths = (response.body.details.issues as { path: string }[]).map(
      (issue) => issue.path,
    );
    expect(paths).toContain('amount');
    expect(JSON.stringify(response.body.details)).toContain('extra');
  });

  it('returns 400 MALFORMED_JSON for a broken body', async () => {
    const response = await request(app.getHttpServer())
      .post('/__probe/validate')
      .set(authHeader())
      .set('content-type', 'application/json')
      .send('{"amount": ');
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('MALFORMED_JSON');
    expect(typeof response.body.requestId).toBe('string');
  });

  it('returns 404 NOT_FOUND in the same format for unknown routes', async () => {
    const response = await request(app.getHttpServer())
      .get('/nope')
      .set(authHeader());
    expect(response.status).toBe(404);
    expect(response.body.code).toBe('NOT_FOUND');
    expect(typeof response.body.requestId).toBe('string');
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('returns 500 INTERNAL_ERROR without internal details', async () => {
    const response = await request(app.getHttpServer())
      .get('/__probe/crash')
      .set(authHeader());
    expect(response.status).toBe(500);
    expect(response.body.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(response.body)).not.toContain('secret');
  });

  it('returns 503 with Retry-After when the database is unreachable', async () => {
    const response = await request(app.getHttpServer())
      .get('/__probe/db-down')
      .set(authHeader());
    expect(response.status).toBe(503);
    expect(response.headers['retry-after']).toBe('1');
    expect(response.body.code).toBe('SERVICE_UNAVAILABLE');
  });
});
