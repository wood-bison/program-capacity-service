import type { INestApplication } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  capacityMovements,
  outbox,
  reservations,
} from '../src/database/schema.js';
import { MessageProcessor } from '../src/messaging/inbound/message.processor.js';
import type { DeadLetter } from '../src/messaging/kafka/dead-letter.publisher.js';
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
import {
  buildKafkaRecord,
  buildTreasuryMessage,
} from './support/kafka-messages.js';
import { createTestAppCapturingDeadLetters } from './support/test-app.js';

type SnapshotReservationPayload = {
  invoiceId: string;
  status: string;
  remainingAmount: string;
};

describe('PROGRAM_RECONCILIATION', () => {
  let app: INestApplication;
  let api: CapacityClient;
  let testDb: TestDb;
  let processor: MessageProcessor;
  let deadLetters: DeadLetter[];
  let lastVersion = 10;

  const reserveInvoice = (
    programId: string,
    invoiceId: string,
    amount: string,
    currency = 'USD',
  ) => api.reserve(programId, { invoiceId, amount, currency }).expect(201);
  const releaseInFull = (programId: string, invoiceId: string) =>
    api.release(programId, invoiceId, { releaseId: 'r' }).expect(201);
  const readAvailability = async (programId: string) =>
    (await api.getAvailability(programId)).body as Record<string, unknown>;
  const readReservation = async (programId: string, invoiceId: string) =>
    (await api.getReservation(programId, invoiceId)).body as Record<
      string,
      unknown
    >;
  const processMessage = (message: Record<string, unknown>) =>
    processor.process(buildKafkaRecord(message));

  const ageLocalChanges = (programId: string) =>
    testDb.db.execute(
      sql`update reservations set last_local_change_at = now() - interval '1 hour' where program_id = ${programId}`,
    );

  const buildReconciliationMessage = (
    programId: string,
    snapshot: SnapshotReservationPayload[],
    {
      limit = '1000.00',
      asOf = new Date(),
      version = (lastVersion += 1),
    }: { limit?: string; asOf?: Date; version?: number } = {},
  ) =>
    buildTreasuryMessage(
      'PROGRAM_RECONCILIATION',
      programId,
      {
        asOf: asOf.toISOString(),
        limit: { amount: limit, currency: 'USD' },
        status: 'ACTIVE',
        reservations: snapshot,
      },
      { version },
    );

  beforeAll(async () => {
    ({ app, deadLetters } = await createTestAppCapturingDeadLetters());
    api = createCapacityClient(app);
    processor = app.get(MessageProcessor);
    testDb = openTestDb();
  });

  beforeEach(() => {
    deadLetters.length = 0;
  });

  afterAll(async () => {
    await app.close();
    await testDb.close();
  });

  it('records a different remaining amount as an adjustment and keeps the original amounts', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 1_000_00n,
    });
    await reserveInvoice(programId, 'inv-1', '100.00', 'EUR');
    await ageLocalChanges(programId);

    expect(
      await processMessage(
        buildReconciliationMessage(programId, [
          { invoiceId: 'inv-1', status: 'RESERVED', remainingAmount: '100.00' },
        ]),
      ),
    ).toBe('processed');

    expect(await readAvailability(programId)).toMatchObject({
      reserved: '100.00',
      limit: '1000.00',
    });
    expect(await readReservation(programId, 'inv-1')).toMatchObject({
      programAmount: { amount: '108.34' },
      adjustment: { amount: '-8.34' },
      remaining: { amount: '100.00' },
    });
    const released = await api
      .release(programId, 'inv-1', { releaseId: 'rel-1' })
      .expect(201);
    expect(released.body.programAmount.amount).toBe('100.00');
    expect(await readCapacityInvariant(testDb.db, programId)).toEqual({
      reserved: 0n,
      sumOfRemaining: 0n,
    });
  });

  it('closes a reservation the treasury reports as released', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 1_000_00n,
    });
    await reserveInvoice(programId, 'inv-1', '50.00');
    await ageLocalChanges(programId);

    await processMessage(
      buildReconciliationMessage(programId, [
        { invoiceId: 'inv-1', status: 'RELEASED', remainingAmount: '0' },
      ]),
    );

    expect(await readReservation(programId, 'inv-1')).toMatchObject({
      status: 'RELEASED',
      closeReason: 'RECONCILED',
    });
    expect(await readAvailability(programId)).toMatchObject({
      reserved: '0.00',
    });
    const movements = await testDb.db
      .select()
      .from(capacityMovements)
      .where(
        and(
          eq(capacityMovements.programId, programId),
          eq(capacityMovements.type, 'RECONCILIATION_RELEASE'),
        ),
      );
    expect(movements).toHaveLength(1);
  });

  it('publishes an event and keeps a release record for every change it makes', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 1_000_00n,
    });
    await reserveInvoice(programId, 'inv-a', '100.00');
    await reserveInvoice(programId, 'inv-b', '50.00');
    await ageLocalChanges(programId);
    const message = buildReconciliationMessage(
      programId,
      [
        { invoiceId: 'inv-a', status: 'RESERVED', remainingAmount: '80.00' },
        { invoiceId: 'inv-b', status: 'RELEASED', remainingAmount: '0' },
      ],
      { limit: '900.00' },
    );
    expect(await processMessage(message)).toBe('processed');

    const events = await testDb.db
      .select()
      .from(outbox)
      .where(eq(outbox.key, programId))
      .orderBy(outbox.id);
    const fromReconciliation = events.filter(
      (event) => event.correlationId === message.messageId,
    );
    expect(fromReconciliation.map((event) => event.payload)).toEqual([
      expect.objectContaining({
        type: 'RESERVATION_ADJUSTED',
        invoiceId: 'inv-a',
        adjustment: { amount: '-20.00', currency: 'USD' },
        remaining: { amount: '80.00', currency: 'USD' },
      }),
      expect.objectContaining({
        type: 'RESERVATION_RELEASED',
        invoiceId: 'inv-b',
        reason: 'RECONCILIATION',
        releaseId: `reconciliation:${String(message.messageId)}`,
        programAmount: { amount: '50.00', currency: 'USD' },
        fullyReleased: true,
      }),
      expect.objectContaining({
        type: 'PROGRAM_UPDATED',
        limit: { amount: '900.00', currency: 'USD' },
        previousLimit: { amount: '1000.00', currency: 'USD' },
      }),
    ]);
    const closed = await readReservation(programId, 'inv-b');
    expect(closed.releases).toEqual([
      expect.objectContaining({
        releaseId: `reconciliation:${String(message.messageId)}`,
        source: 'KAFKA',
      }),
    ]);
    expect(await readCapacityInvariant(testDb.db, programId)).toEqual({
      reserved: 80_00n,
      sumOfRemaining: 80_00n,
    });
  });

  it('keeps reservations created or released after the snapshot was taken', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 1_000_00n,
    });
    await reserveInvoice(programId, 'inv-new', '10.00');
    await reserveInvoice(programId, 'inv-gone', '20.00');
    await releaseInFull(programId, 'inv-gone');

    await processMessage(
      buildReconciliationMessage(
        programId,
        [
          {
            invoiceId: 'inv-gone',
            status: 'RESERVED',
            remainingAmount: '20.00',
          },
        ],
        { asOf: new Date(Date.now() - 10_000) },
      ),
    );

    expect(await readReservation(programId, 'inv-new')).toMatchObject({
      status: 'RESERVED',
    });
    expect(await readReservation(programId, 'inv-gone')).toMatchObject({
      status: 'RELEASED',
      closeReason: 'REPAID',
    });
    expect(await readAvailability(programId)).toMatchObject({
      reserved: '10.00',
    });
  });

  it('never re-opens a reservation released locally, even outside the grace window', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 1_000_00n,
    });
    await reserveInvoice(programId, 'inv-1', '20.00');
    await releaseInFull(programId, 'inv-1');
    await ageLocalChanges(programId);

    await processMessage(
      buildReconciliationMessage(programId, [
        { invoiceId: 'inv-1', status: 'RESERVED', remainingAmount: '20.00' },
      ]),
    );
    expect(await readReservation(programId, 'inv-1')).toMatchObject({
      status: 'RELEASED',
    });
    expect(await readAvailability(programId)).toMatchObject({
      reserved: '0.00',
    });
  });

  it('applies the limit and status, allowing the limit below reserved', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 1_000_00n,
    });
    await reserveInvoice(programId, 'inv-1', '600.00');
    await ageLocalChanges(programId);
    await processMessage(
      buildReconciliationMessage(
        programId,
        [{ invoiceId: 'inv-1', status: 'RESERVED', remainingAmount: '600.00' }],
        { limit: '500.00' },
      ),
    );
    expect(await readAvailability(programId)).toMatchObject({
      limit: '500.00',
      available: '-100.00',
      overLimit: true,
    });
  });

  it('treats a snapshot asOf in the future as now (clock skew)', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 1_000_00n,
    });
    await reserveInvoice(programId, 'inv-1', '50.00');
    await testDb.db.execute(
      sql`update reservations set last_local_change_at = now() - interval '30 seconds' where program_id = ${programId}`,
    );
    await processMessage(
      buildReconciliationMessage(
        programId,
        [{ invoiceId: 'inv-1', status: 'RESERVED', remainingAmount: '10.00' }],
        { asOf: new Date(Date.now() + 3_600_000) },
      ),
    );
    expect(await readReservation(programId, 'inv-1')).toMatchObject({
      adjustment: { amount: '0.00' },
    });
    expect(await readAvailability(programId)).toMatchObject({
      reserved: '50.00',
    });
  });

  it('ignores a snapshot with an older version', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 1_000_00n,
    });
    await processMessage(
      buildReconciliationMessage(programId, [], { limit: '700.00' }),
    );
    const older = buildReconciliationMessage(programId, [], {
      limit: '1.00',
      version: 1,
    });
    expect(await processMessage(older)).toBe('processed');
    expect(await readAvailability(programId)).toMatchObject({
      limit: '700.00',
    });
  });

  it('creates an unknown program from its snapshot', async () => {
    const programId = uniqueId('prg-snap');
    await processMessage(
      buildReconciliationMessage(programId, [], { limit: '250.00' }),
    );
    expect(await readAvailability(programId)).toMatchObject({
      currency: 'USD',
      limit: '250.00',
      reserved: '0.00',
    });
  });

  it('sends a snapshot in another currency or with duplicate invoices to the DLQ', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'EUR',
      limitMinor: 100n,
    });
    expect(
      await processMessage(buildReconciliationMessage(programId, [])),
    ).toBe('dead-lettered');
    expect(deadLetters[0]!.reason).toBe('PROGRAM_CURRENCY_CHANGE');

    const duplicateInvoices = buildReconciliationMessage(uniqueId('prg'), [
      { invoiceId: 'a', status: 'RESERVED', remainingAmount: '1.00' },
      { invoiceId: 'a', status: 'RESERVED', remainingAmount: '2.00' },
    ]);
    expect(await processMessage(duplicateInvoices)).toBe('dead-lettered');
    expect(deadLetters[1]!.reason).toBe('INVALID_PAYLOAD');
  });

  it('runs alongside parallel releases and reservations without deadlocks', async () => {
    const programId = await createProgram(testDb.db, {
      currency: 'USD',
      limitMinor: 10_000_00n,
    });
    for (let index = 0; index < 10; index += 1)
      await reserveInvoice(programId, `inv-${index}`, '10.00');
    await ageLocalChanges(programId);

    const snapshot = Array.from({ length: 10 }, (_, index) => ({
      invoiceId: `inv-${index}`,
      status: 'RESERVED',
      remainingAmount: '9.00',
    }));
    const results = await Promise.all([
      ...Array.from({ length: 5 }, (_, index) =>
        api
          .release(programId, `inv-${index}`, { releaseId: `rel-${index}` })
          .then((response) => response.status),
      ),
      ...Array.from({ length: 5 }, (_, index) =>
        api
          .reserve(programId, {
            invoiceId: `inv-new-${index}`,
            amount: '1.00',
            currency: 'USD',
          })
          .then((response) => response.status),
      ),
      processMessage(
        buildReconciliationMessage(programId, snapshot, { limit: '10000.00' }),
      ),
    ]);
    expect(results.slice(0, 10).every((status) => status === 201)).toBe(true);
    expect(results[10]).toBe('processed');
    expect(deadLetters).toHaveLength(0);
    expect(await readCapacityInvariant(testDb.db, programId)).toSatisfy(
      (value: { reserved: bigint; sumOfRemaining: bigint }) =>
        value.reserved === value.sumOfRemaining,
    );
    const openReservations = await testDb.db
      .select()
      .from(reservations)
      .where(
        and(
          eq(reservations.programId, programId),
          sql`${reservations.status} <> 'RELEASED'`,
        ),
      );
    expect(openReservations.length).toBe(10);
  });
});
