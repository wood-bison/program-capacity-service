import type { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createCapacityClient,
  type CapacityClient,
} from './support/capacity-client.js';
import { createProgram, openTestDb, type TestDb } from './support/db.js';
import { createTestApp } from './support/test-app.js';

describe('GET /v1/programs/:programId/availability', () => {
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

  it('reflects reservations and releases immediately', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 10_000_000_00n,
    });

    const initial = await api.getAvailability(programId);
    expect(initial.status).toBe(200);
    expect(initial.body).toMatchObject({
      programId,
      currency: 'USD',
      status: 'ACTIVE',
      limit: '10000000.00',
      reserved: '0.00',
      available: '10000000.00',
      overLimit: false,
    });

    await api
      .reserve(programId, {
        invoiceId: 'inv-a',
        amount: '1250.10',
        currency: 'EUR',
      })
      .expect(201);
    expect((await api.getAvailability(programId)).body).toMatchObject({
      reserved: '1354.36',
      available: '9998645.64',
    });

    await api.release(programId, 'inv-a', { releaseId: 'rel-a' }).expect(201);
    expect((await api.getAvailability(programId)).body).toMatchObject({
      reserved: '0.00',
      available: '10000000.00',
    });
  });

  it('reports negative availability and blocks new reservations when the limit drops below reserved', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'JPY',
      limitMinor: 1_000n,
    });
    await api
      .reserve(programId, {
        invoiceId: 'inv-j',
        amount: '800',
        currency: 'JPY',
      })
      .expect(201);
    await testDb.db.execute(
      sql`update programs set limit_minor = 500 where id = ${programId}`,
    );

    expect((await api.getAvailability(programId)).body).toMatchObject({
      limit: '500',
      reserved: '800',
      available: '-300',
      overLimit: true,
    });
    const blocked = await api.reserve(programId, {
      invoiceId: 'inv-k',
      amount: '1',
      currency: 'JPY',
    });
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('INSUFFICIENT_CAPACITY');
  });

  it('returns 404 for an unknown program', async () => {
    const response = await api.getAvailability('prg-unknown');
    expect(response.status).toBe(404);
    expect(response.body.code).toBe('PROGRAM_NOT_FOUND');
  });
});
