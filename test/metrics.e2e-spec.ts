import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authHeader } from './support/auth.js';
import {
  createCapacityClient,
  type CapacityClient,
} from './support/capacity-client.js';
import { createProgram, openTestDb, type TestDb } from './support/db.js';
import { createTestApp } from './support/test-app.js';

describe('GET /metrics', () => {
  let app: INestApplication;
  let api: CapacityClient;
  let testDb: TestDb;

  beforeAll(async () => {
    app = await createTestApp();
    api = createCapacityClient(app);
    testDb = openTestDb();
  });

  afterAll(async () => {
    await app.close();
    await testDb.close();
  });

  it('exposes business and HTTP metrics with low-cardinality labels', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 100n,
    });
    await api
      .reserve(programId, {
        invoiceId: 'inv-m',
        amount: '0.50',
        currency: 'USD',
      })
      .expect(201);
    await api
      .reserve(programId, {
        invoiceId: 'inv-n',
        amount: '5.00',
        currency: 'USD',
      })
      .expect(409);

    const response = await request(app.getHttpServer())
      .get('/metrics')
      .set(authHeader());
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('text/plain');
    expect(response.text).toContain(
      'capacity_reservations_total{outcome="created"} 1',
    );
    expect(response.text).toContain(
      'capacity_reservations_total{outcome="INSUFFICIENT_CAPACITY"} 1',
    );
    expect(response.text).toContain(
      'route="/v1/programs/:programId/reservations"',
    );
    expect(response.text).toContain('process_cpu_user_seconds_total');
    expect(response.text).toContain(
      'capacity_kafka_consumer_last_heartbeat_seconds 0',
    );
    expect(response.text).toMatch(/capacity_outbox_pending_events \d+/);
    expect(response.text).not.toContain(programId);
  });
});
