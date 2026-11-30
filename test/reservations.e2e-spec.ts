import type { INestApplication } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  capacityMovements,
  fxRates,
  outbox,
  reservations,
} from '../src/database/schema.js';
import {
  createCapacityClient,
  type CapacityClient,
} from './support/capacity-client.js';
import {
  createProgram,
  openTestDb,
  readCapacityInvariant,
  uniqueId,
  type TestDb,
} from './support/db.js';
import { createTestApp } from './support/test-app.js';

describe('POST /v1/programs/:programId/reservations', () => {
  let app: INestApplication;
  let api: CapacityClient;
  let testDb: TestDb;

  beforeAll(async () => {
    app = await createTestApp({
      env: { SUPPORTED_CURRENCIES: 'USD,EUR,GBP,JPY,BHD,CHF,SEK' },
    });
    api = createCapacityClient(app);
    testDb = openTestDb();
  });

  afterAll(async () => {
    await app.close();
    await testDb.close();
  });

  it('reserves in the program currency and returns amounts as strings', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 100_000_00n,
    });
    const response = await api.reserve(programId, {
      invoiceId: 'inv-1',
      amount: '2500.00',
      currency: 'USD',
    });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      programId,
      invoiceId: 'inv-1',
      status: 'RESERVED',
      invoiceAmount: { amount: '2500.00', currency: 'USD' },
      programAmount: { amount: '2500.00', currency: 'USD' },
      fx: null,
      remaining: { amount: '2500.00', currency: 'USD' },
      availability: {
        limit: '100000.00',
        reserved: '2500.00',
        available: '97500.00',
        overLimit: false,
      },
    });
    expect(await readCapacityInvariant(testDb.db, programId)).toEqual({
      reserved: 250000n,
      sumOfRemaining: 250000n,
    });
  });

  it('converts another currency at the stored rate, rounds up and returns the rate', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 1_000_000_00n,
    });
    const response = await api.reserve(programId, {
      invoiceId: 'inv-eur',
      amount: '1250.10',
      currency: 'EUR',
    });

    expect(response.status).toBe(201);
    expect(response.body.programAmount).toEqual({
      amount: '1354.36',
      currency: 'USD',
    });
    expect(response.body.fx).toMatchObject({
      base: 'EUR',
      quote: 'USD',
      rate: '1.0834000000',
    });
  });

  it('uses the inverse direction of a stored pair (USD invoice into a JPY program)', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'JPY',
      limitMinor: 10_000_000n,
    });
    const response = await api.reserve(programId, {
      invoiceId: 'inv-usd',
      amount: '10.01',
      currency: 'USD',
    });
    expect(response.status).toBe(201);
    expect(response.body.programAmount).toEqual({
      amount: '1554',
      currency: 'JPY',
    });
  });

  it('returns 200 with the original reservation for a repeated request', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 10_000_00n,
    });
    const first = await api.reserve(programId, {
      invoiceId: 'inv-r',
      amount: '100.10',
      currency: 'USD',
    });
    const second = await api.reserve(programId, {
      invoiceId: 'inv-r',
      amount: '100.1',
      currency: 'USD',
    });

    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body.createdAt).toBe(first.body.createdAt);
    expect(second.body.availability.reserved).toBe('100.10');
  });

  it('returns 200 for a repeated request after the program was frozen, and 409 for a new one', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 10_000_00n,
    });
    await api
      .reserve(programId, {
        invoiceId: 'inv-f',
        amount: '5.00',
        currency: 'USD',
      })
      .expect(201);
    await testDb.db.execute(
      sql`update programs set status = 'FROZEN' where id = ${programId}`,
    );

    await api
      .reserve(programId, {
        invoiceId: 'inv-f',
        amount: '5.00',
        currency: 'USD',
      })
      .expect(200);
    const newReservation = await api.reserve(programId, {
      invoiceId: 'inv-g',
      amount: '5.00',
      currency: 'USD',
    });
    expect(newReservation.status).toBe(409);
    expect(newReservation.body.code).toBe('PROGRAM_NOT_ACTIVE');
  });

  it('returns 200 with the stored reservation for a repeated request after it was released', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 100_00n,
    });
    const body = { invoiceId: 'inv-r', amount: '5.00', currency: 'USD' };
    await api.reserve(programId, body).expect(201);
    await api.release(programId, 'inv-r', { releaseId: 'rel-all' }).expect(201);

    const repeat = await api.reserve(programId, body);
    expect(repeat.status).toBe(200);
    expect(repeat.body).toMatchObject({
      status: 'RELEASED',
      closeReason: 'REPAID',
    });
    expect(repeat.body.availability.reserved).toBe('0.00');
  });

  it('rejects the same invoice with different data (409 IDEMPOTENCY_CONFLICT)', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 10_000_00n,
    });
    await api
      .reserve(programId, {
        invoiceId: 'inv-c',
        amount: '5.00',
        currency: 'USD',
      })
      .expect(201);
    const response = await api.reserve(programId, {
      invoiceId: 'inv-c',
      amount: '6.00',
      currency: 'USD',
    });
    expect(response.status).toBe(409);
    expect(response.body.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('rejects a reservation larger than what is available (409) and changes nothing', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 100_00n,
    });
    await api
      .reserve(programId, {
        invoiceId: 'inv-a',
        amount: '60.00',
        currency: 'USD',
      })
      .expect(201);
    const response = await api.reserve(programId, {
      invoiceId: 'inv-b',
      amount: '40.01',
      currency: 'USD',
    });

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({
      code: 'INSUFFICIENT_CAPACITY',
      details: { available: { amount: '40.00', currency: 'USD' } },
    });
    const rows = await testDb.db
      .select()
      .from(reservations)
      .where(eq(reservations.programId, programId));
    expect(rows).toHaveLength(1);
    expect(await readCapacityInvariant(testDb.db, programId)).toEqual({
      reserved: 6000n,
      sumOfRemaining: 6000n,
    });
  });

  it('writes a ledger movement and an outbox event with the reservation', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 100_00n,
    });
    await api
      .reserve(programId, {
        invoiceId: 'inv-l',
        amount: '1.00',
        currency: 'USD',
      })
      .expect(201);
    const movements = await testDb.db
      .select()
      .from(capacityMovements)
      .where(eq(capacityMovements.programId, programId));
    expect(movements).toMatchObject([
      { type: 'RESERVE', deltaReservedMinor: 100n, source: 'API' },
    ]);
    const events = await testDb.db
      .select()
      .from(outbox)
      .where(eq(outbox.key, programId));
    expect(events[0]!.payload).toMatchObject({
      type: 'RESERVATION_CREATED',
      invoiceId: 'inv-l',
    });
  });

  it.each([
    [{ invoiceId: 'x', amount: '10.001', currency: 'USD' }, 'INVALID_AMOUNT'],
    [{ invoiceId: 'x', amount: '0', currency: 'USD' }, 'INVALID_AMOUNT'],
    [{ invoiceId: 'x', amount: '1.5', currency: 'JPY' }, 'INVALID_AMOUNT'],
    [{ invoiceId: 'x', amount: 10, currency: 'USD' }, 'VALIDATION_FAILED'],
    [{ invoiceId: 'x', amount: '-1', currency: 'USD' }, 'INVALID_AMOUNT'],
    [{ invoiceId: 'x', amount: '1e3', currency: 'USD' }, 'INVALID_AMOUNT'],
    [
      { invoiceId: 'x', amount: '1', currency: 'USD', extra: 1 },
      'VALIDATION_FAILED',
    ],
    [{ invoiceId: 'x', amount: '1', currency: 'NOK' }, 'UNSUPPORTED_CURRENCY'],
    [{ invoiceId: 'x', amount: '1', currency: 'XYZ' }, 'UNSUPPORTED_CURRENCY'],
  ])('rejects %j with 422 %s', async (body, code) => {
    const response = await api.reserve('prg-usd-1', body);
    expect(response.status).toBe(422);
    expect(response.body.code).toBe(code);
  });

  it('returns 404 for an unknown program', async () => {
    const response = await api.reserve('prg-missing', {
      invoiceId: 'x',
      amount: '1',
      currency: 'USD',
    });
    expect(response.status).toBe(404);
    expect(response.body.code).toBe('PROGRAM_NOT_FOUND');
  });

  it('rejects a missing or stale FX rate (422)', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'SEK',
      limitMinor: 1_000_000_00n,
    });
    const missing = await api.reserve(programId, {
      invoiceId: 'inv-chf',
      amount: '1.00',
      currency: 'CHF',
    });
    expect(missing.status).toBe(422);
    expect(missing.body.code).toBe('FX_RATE_NOT_FOUND');

    await testDb.db.insert(fxRates).values({
      base: 'CHF',
      quote: 'SEK',
      rate: '12.1000000000',
      asOf: new Date(Date.now() - 3 * 24 * 3600 * 1000),
    });
    const stale = await api.reserve(programId, {
      invoiceId: 'inv-chf',
      amount: '1.00',
      currency: 'CHF',
    });
    expect(stale.status).toBe(422);
    expect(stale.body.code).toBe('FX_RATE_STALE');
  });

  it('never exceeds the limit under parallel requests (50 x 10.00 against 100.00)', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 100_00n,
    });
    const results = await Promise.all(
      Array.from({ length: 50 }, (_, index) =>
        api.reserve(programId, {
          invoiceId: `inv-${index}`,
          amount: '10.00',
          currency: 'USD',
        }),
      ),
    );
    const statuses = results.map((response) => response.status);
    expect(statuses.filter((status) => status === 201)).toHaveLength(10);
    expect(statuses.filter((status) => status === 409)).toHaveLength(40);
    expect(await readCapacityInvariant(testDb.db, programId)).toEqual({
      reserved: 10000n,
      sumOfRemaining: 10000n,
    });
  });

  it('creates one reservation for 10 identical parallel requests', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 100_00n,
    });
    const invoiceId = uniqueId('inv');
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        api.reserve(programId, { invoiceId, amount: '7.00', currency: 'USD' }),
      ),
    );
    const statuses = results
      .map((response) => response.status)
      .sort((a, b) => a - b);
    expect(statuses).toEqual([
      200, 200, 200, 200, 200, 200, 200, 200, 200, 201,
    ]);
    const rows = await testDb.db
      .select()
      .from(reservations)
      .where(
        and(
          eq(reservations.programId, programId),
          eq(reservations.invoiceId, invoiceId),
        ),
      );
    expect(rows).toHaveLength(1);
    expect(await readCapacityInvariant(testDb.db, programId)).toEqual({
      reserved: 700n,
      sumOfRemaining: 700n,
    });
  });
});

describe('GET /v1/programs/:programId/reservations/:invoiceId', () => {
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

  it('returns the reservation with an empty release list, or 404', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'EUR',
      limitMinor: 1_000_00n,
    });
    await api
      .reserve(programId, {
        invoiceId: 'inv-get',
        amount: '10.00',
        currency: 'EUR',
      })
      .expect(201);

    const found = await api.getReservation(programId, 'inv-get');
    expect(found.status).toBe(200);
    expect(found.body).toMatchObject({ invoiceId: 'inv-get', releases: [] });

    const missing = await api.getReservation(programId, 'inv-none');
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe('RESERVATION_NOT_FOUND');
  });
});
