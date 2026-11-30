import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ShutdownService } from '../src/common/lifecycle/shutdown.service.js';
import { authHeader } from './support/auth.js';
import { createTestApp } from './support/test-app.js';

describe('health endpoints', () => {
  let app: INestApplication;

  const getHealth = (path: string) =>
    request(app.getHttpServer()).get(path).set(authHeader());

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  describe('GET /health/live', () => {
    it('returns 200', async () => {
      const response = await getHealth('/health/live');
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ status: 'ok' });
    });
  });

  describe('GET /health/ready', () => {
    it('returns 200 while running', async () => {
      const response = await getHealth('/health/ready');
      expect(response.status).toBe(200);
      expect(response.body.info.lifecycle.state).toBe('running');
      expect(response.body.info.database.status).toBe('up');
    });

    it('returns 503 once shutdown has started', async () => {
      app.get(ShutdownService).onModuleDestroy();
      const response = await getHealth('/health/ready');
      expect(response.status).toBe(503);
      expect(response.body.error.lifecycle.state).toBe('shutting_down');
    });
  });
});
