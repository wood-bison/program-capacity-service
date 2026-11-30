import type { INestApplication } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  capacityMovements,
  releases,
  reservations,
} from '../src/database/schema.js';
import {
  createCapacityClient,
  type CapacityClient,
} from './support/capacity-client.js';
import {
  readCapacityInvariant,
  createProgram,
  openTestDb,
  type TestDb,
} from './support/db.js';
import { createTestApp } from './support/test-app.js';

describe('POST /v1/programs/:programId/reservations/:invoiceId/releases', () => {
  let app: INestApplication;
  let api: CapacityClient;
  let testDb: TestDb;

  const reserveInvoice = (
    programId: string,
    invoiceId: string,
    amount: string,
    currency: string,
  ) => api.reserve(programId, { invoiceId, amount, currency }).expect(201);

  const release = (
    programId: string,
    invoiceId: string,
    body: Record<string, unknown>,
  ) => api.release(programId, invoiceId, body);

  beforeAll(async () => {
    app = await createTestApp();
    api = createCapacityClient(app);
    testDb = openTestDb();
  });

  afterAll(async () => {
    await app.close();
    await testDb.close();
  });

  it('releases the whole remaining amount when no amount is sent', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 1_000_00n,
    });
    await reserveInvoice(programId, 'inv-1', '250.00', 'USD');

    const response = await release(programId, 'inv-1', { releaseId: 'rel-1' });
    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      releaseId: 'rel-1',
      invoiceAmount: { amount: '250.00', currency: 'USD' },
      programAmount: { amount: '250.00', currency: 'USD' },
      reservation: {
        status: 'RELEASED',
        closeReason: 'REPAID',
        remaining: { amount: '0.00' },
      },
      availability: { reserved: '0.00', available: '1000.00' },
    });
    expect(await readCapacityInvariant(testDb.db, programId)).toEqual({
      reserved: 0n,
      sumOfRemaining: 0n,
    });
  });

  it('returns exactly the reserved amount over three partial releases of a converted invoice', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 1_000_00n,
    });
    const reserved = await reserveInvoice(programId, 'inv-p', '100.00', 'EUR');
    expect(reserved.body.programAmount.amount).toBe('108.34');

    const parts = ['33.33', '33.33', '33.34'];
    const returned: string[] = [];
    for (const [index, amount] of parts.entries()) {
      const response = await release(programId, 'inv-p', {
        releaseId: `rel-${index}`,
        amount,
        currency: 'EUR',
      });
      expect(response.status).toBe(201);
      returned.push(response.body.programAmount.amount as string);
    }
    expect(returned).toEqual(['36.10', '36.11', '36.13']);
    const final = await api.getReservation(programId, 'inv-p');
    expect(final.body).toMatchObject({
      status: 'RELEASED',
      remaining: { amount: '0.00' },
    });
    expect(final.body.releases).toHaveLength(3);
    expect(await readCapacityInvariant(testDb.db, programId)).toEqual({
      reserved: 0n,
      sumOfRemaining: 0n,
    });
  });

  it('releases at the reservation rate even after the stored rate changed', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'GBP',
      limitMinor: 1_000_00n,
    });
    const reserved = await reserveInvoice(
      programId,
      'inv-fx',
      '100.000',
      'BHD',
    );
    expect(reserved.body.programAmount).toEqual({
      amount: '210.24',
      currency: 'GBP',
    });
    await testDb.db.execute(
      sql`update fx_rates set rate = 3.5 where base = 'BHD' and quote = 'GBP'`,
    );
    try {
      const response = await release(programId, 'inv-fx', {
        releaseId: 'rel-fx',
      });
      expect(response.body.programAmount).toEqual({
        amount: '210.24',
        currency: 'GBP',
      });
    } finally {
      await testDb.db.execute(
        sql`update fx_rates set rate = 2.1024 where base = 'BHD' and quote = 'GBP'`,
      );
    }
  });

  it('returns 200 for a repeated releaseId without releasing twice, and 409 when its amount differs', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 1_000_00n,
    });
    await reserveInvoice(programId, 'inv-i', '100.00', 'USD');
    const body = { releaseId: 'rel-i', amount: '30.00', currency: 'USD' };

    const first = await release(programId, 'inv-i', body);
    const second = await release(programId, 'inv-i', {
      ...body,
      amount: '30.0',
    });
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body.programAmount.amount).toBe('30.00');
    expect(second.body.availability.reserved).toBe('70.00');

    const conflict = await release(programId, 'inv-i', {
      ...body,
      amount: '31.00',
    });
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('returns 200 for a repeated full release after the reservation is closed, and 409 for a new release', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 1_000_00n,
    });
    await reserveInvoice(programId, 'inv-full', '10.00', 'USD');
    await release(programId, 'inv-full', { releaseId: 'rel-full' }).expect(201);
    await release(programId, 'inv-full', { releaseId: 'rel-full' }).expect(200);
    const newRelease = await release(programId, 'inv-full', {
      releaseId: 'rel-other',
    });
    expect(newRelease.status).toBe(409);
    expect(newRelease.body.code).toBe('RESERVATION_ALREADY_RELEASED');
  });

  it('rejects a release above the remaining amount (409), in a wrong currency (422) or with an amount but no currency (422)', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 1_000_00n,
    });
    await reserveInvoice(programId, 'inv-x', '100.00', 'EUR');

    const tooMuch = await release(programId, 'inv-x', {
      releaseId: 'r1',
      amount: '100.01',
      currency: 'EUR',
    });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.code).toBe('RELEASE_EXCEEDS_RESERVED');

    const wrongCurrency = await release(programId, 'inv-x', {
      releaseId: 'r2',
      amount: '10.00',
      currency: 'USD',
    });
    expect(wrongCurrency.status).toBe(422);
    expect(wrongCurrency.body.code).toBe('CURRENCY_MISMATCH');

    const amountWithoutCurrency = await release(programId, 'inv-x', {
      releaseId: 'r3',
      amount: '10.00',
    });
    expect(amountWithoutCurrency.status).toBe(422);
    expect(amountWithoutCurrency.body.code).toBe('VALIDATION_FAILED');
  });

  it('allows releases on a frozen program', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 1_000_00n,
    });
    await reserveInvoice(programId, 'inv-fr', '10.00', 'USD');
    await testDb.db.execute(
      sql`update programs set status = 'FROZEN' where id = ${programId}`,
    );
    await release(programId, 'inv-fr', { releaseId: 'rel-fr' }).expect(201);
  });

  it('returns 404 for an unknown reservation', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 1_000_00n,
    });
    const response = await release(programId, 'inv-none', { releaseId: 'rel' });
    expect(response.status).toBe(404);
    expect(response.body.code).toBe('RESERVATION_NOT_FOUND');
  });

  it('records a ledger movement and updates the local change time', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 1_000_00n,
    });
    await reserveInvoice(programId, 'inv-led', '10.00', 'USD');
    const [before] = await testDb.db
      .select()
      .from(reservations)
      .where(eq(reservations.programId, programId));
    await release(programId, 'inv-led', {
      releaseId: 'rel-led',
      amount: '4.00',
      currency: 'USD',
    }).expect(201);
    const [after] = await testDb.db
      .select()
      .from(reservations)
      .where(eq(reservations.programId, programId));
    expect(after!.lastLocalChangeAt.getTime()).toBeGreaterThan(
      before!.lastLocalChangeAt.getTime(),
    );

    const movements = await testDb.db
      .select()
      .from(capacityMovements)
      .where(eq(capacityMovements.programId, programId));
    expect(
      movements.map((movement) => [movement.type, movement.deltaReservedMinor]),
    ).toEqual([
      ['RESERVE', 1000n],
      ['RELEASE', -400n],
    ]);
  });

  it('keeps the invariant under parallel partial releases', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 1_000_00n,
    });
    await reserveInvoice(programId, 'inv-par', '100.00', 'USD');
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        release(programId, 'inv-par', {
          releaseId: `rel-${index}`,
          amount: '7.00',
          currency: 'USD',
        }),
      ),
    );
    const statuses = results.map((response) => response.status);
    expect(statuses.filter((status) => status === 201)).toHaveLength(14);
    expect(statuses.filter((status) => status === 409)).toHaveLength(6);
    const rows = await testDb.db.select().from(releases);
    expect(
      rows.filter((row) => row.releaseId.startsWith('rel-')).length,
    ).toBeGreaterThanOrEqual(14);
    expect(await readCapacityInvariant(testDb.db, programId)).toEqual({
      reserved: 200n,
      sumOfRemaining: 200n,
    });
  });
});
