import type { INestApplication } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { outbox, programs } from '../src/database/schema.js';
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

describe('treasury messages', () => {
  let app: INestApplication;
  let api: CapacityClient;
  let testDb: TestDb;
  let processor: MessageProcessor;
  let deadLetters: DeadLetter[];

  const processMessage = (message: Record<string, unknown>) =>
    processor.process(buildKafkaRecord(message));
  const readAvailability = async (programId: string) =>
    (await api.getAvailability(programId)).body as Record<string, unknown>;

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

  describe('PROGRAM_UPSERTED', () => {
    it('creates a program, applies a newer version and ignores an older one', async () => {
      const programId = uniqueId('prg-kafka');
      const buildUpsertMessage = (
        version: number,
        amount: string,
        status = 'ACTIVE',
      ) =>
        buildTreasuryMessage(
          'PROGRAM_UPSERTED',
          programId,
          { limit: { amount, currency: 'EUR' }, status },
          { version },
        );

      expect(await processMessage(buildUpsertMessage(1, '1000000.00'))).toBe(
        'processed',
      );
      expect(await readAvailability(programId)).toMatchObject({
        currency: 'EUR',
        limit: '1000000.00',
        status: 'ACTIVE',
      });

      expect(
        await processMessage(buildUpsertMessage(3, '500000.00', 'FROZEN')),
      ).toBe('processed');
      expect(await readAvailability(programId)).toMatchObject({
        limit: '500000.00',
        status: 'FROZEN',
      });

      expect(await processMessage(buildUpsertMessage(2, '9.00'))).toBe(
        'processed',
      );
      expect(await readAvailability(programId)).toMatchObject({
        limit: '500000.00',
        status: 'FROZEN',
      });
      expect(deadLetters).toHaveLength(0);
    });

    it('publishes PROGRAM_UPDATED for a change, but not for a stale message', async () => {
      const programId = uniqueId('prg-kafka');
      const upsert = (version: number, amount: string) =>
        buildTreasuryMessage(
          'PROGRAM_UPSERTED',
          programId,
          { limit: { amount, currency: 'USD' }, status: 'ACTIVE' },
          { version },
        );
      await processMessage(upsert(1, '100.00'));
      await processMessage(upsert(2, '250.00'));
      await processMessage(upsert(2, '250.00'));
      await processMessage(upsert(1, '1.00'));

      const events = await testDb.db
        .select()
        .from(outbox)
        .where(eq(outbox.key, programId))
        .orderBy(outbox.id);
      expect(events.map((event) => event.payload)).toEqual([
        expect.objectContaining({
          type: 'PROGRAM_UPDATED',
          version: '1',
          previousLimit: { amount: '0.00', currency: 'USD' },
          limit: { amount: '100.00', currency: 'USD' },
        }),
        expect.objectContaining({
          type: 'PROGRAM_UPDATED',
          version: '2',
          previousLimit: { amount: '100.00', currency: 'USD' },
          limit: { amount: '250.00', currency: 'USD' },
        }),
      ]);
    });

    it('sends a program currency change to the DLQ', async () => {
      const programId = await createProgram(testDb.db, {
        currency: 'USD',
        limitMinor: 100n,
      });
      const message = buildTreasuryMessage(
        'PROGRAM_UPSERTED',
        programId,
        { limit: { amount: '1.00', currency: 'EUR' }, status: 'ACTIVE' },
        { version: 5 },
      );
      expect(await processMessage(message)).toBe('dead-lettered');
      expect(deadLetters[0]!.reason).toBe('PROGRAM_CURRENCY_CHANGE');
    });

    it.each([
      [
        'no version',
        {},
        { limit: { amount: '1.00', currency: 'USD' }, status: 'ACTIVE' },
        'VERSION_REQUIRED',
      ],
      [
        'unsupported currency',
        { version: 1 },
        { limit: { amount: '1.00', currency: 'NOK' }, status: 'ACTIVE' },
        'UNSUPPORTED_CURRENCY',
      ],
      [
        'too many decimals',
        { version: 1 },
        { limit: { amount: '1.001', currency: 'USD' }, status: 'ACTIVE' },
        'INVALID_AMOUNT',
      ],
      [
        'unknown status',
        { version: 1 },
        { limit: { amount: '1.00', currency: 'USD' }, status: 'OPEN' },
        'INVALID_PAYLOAD',
      ],
    ])(
      'sends a message with %s to the DLQ',
      async (_name, envelopeOverrides, payload, reason) => {
        const message = buildTreasuryMessage(
          'PROGRAM_UPSERTED',
          uniqueId('prg-bad'),
          payload,
          envelopeOverrides,
        );
        expect(await processMessage(message)).toBe('dead-lettered');
        expect(deadLetters[0]!.reason).toBe(reason);
      },
    );
  });

  describe('INVOICE_REPAID', () => {
    async function createProgramWithReservation(
      amount: string,
      currency: string,
    ): Promise<string> {
      const programId = await createProgram(testDb.db, {
        currency: 'USD',
        limitMinor: 10_000_00n,
      });
      await api
        .reserve(programId, { invoiceId: 'inv-1', amount, currency })
        .expect(201);
      return programId;
    }

    it('releases capacity through the same code as the API, once per message', async () => {
      const programId = await createProgramWithReservation('100.00', 'EUR');
      const partial = buildTreasuryMessage('INVOICE_REPAID', programId, {
        invoiceId: 'inv-1',
        releaseId: 'repay-1',
        amount: '40.00',
        currency: 'EUR',
      });

      expect(await processMessage(partial)).toBe('processed');
      expect(await processMessage(partial)).toBe('duplicate');
      expect(await readAvailability(programId)).toMatchObject({
        reserved: '65.01',
      });

      expect(
        await processMessage(
          buildTreasuryMessage('INVOICE_REPAID', programId, {
            invoiceId: 'inv-1',
            releaseId: 'repay-2',
          }),
        ),
      ).toBe('processed');
      expect(await readAvailability(programId)).toMatchObject({
        reserved: '0.00',
      });
      expect(await readCapacityInvariant(testDb.db, programId)).toEqual({
        reserved: 0n,
        sumOfRemaining: 0n,
      });
    });

    it('treats a repayment of an already released reservation as done', async () => {
      const programId = await createProgramWithReservation('10.00', 'USD');
      await api
        .release(programId, 'inv-1', { releaseId: 'api-release' })
        .expect(201);
      expect(
        await processMessage(
          buildTreasuryMessage('INVOICE_REPAID', programId, {
            invoiceId: 'inv-1',
            releaseId: 'repay-1',
          }),
        ),
      ).toBe('processed');
      expect(deadLetters).toHaveLength(0);
    });

    it('applies a repayment reported by both the API and Kafka once', async () => {
      const programId = await createProgramWithReservation('100.00', 'USD');
      const repayment = {
        releaseId: 'repay-1',
        amount: '40.00',
        currency: 'USD',
      };
      await api.release(programId, 'inv-1', repayment).expect(201);

      const message = buildTreasuryMessage('INVOICE_REPAID', programId, {
        invoiceId: 'inv-1',
        ...repayment,
      });
      expect(await processMessage(message)).toBe('processed');
      expect(deadLetters).toHaveLength(0);
      expect(await readAvailability(programId)).toMatchObject({
        reserved: '60.00',
      });
    });

    it('sends a repayment for an unknown invoice to the DLQ', async () => {
      const programId = await createProgram(testDb.db, {
        currency: 'USD',
        limitMinor: 100n,
      });
      const message = buildTreasuryMessage('INVOICE_REPAID', programId, {
        invoiceId: 'inv-none',
        releaseId: 'repay-1',
      });
      expect(await processMessage(message)).toBe('dead-lettered');
      expect(deadLetters[0]!.reason).toBe('RESERVATION_NOT_FOUND');
    });

    it('applies a repayment regardless of the program version', async () => {
      const programId = await createProgramWithReservation('10.00', 'USD');
      await testDb.db
        .update(programs)
        .set({ treasuryVersion: 100n })
        .where(eq(programs.id, programId));
      const late = buildTreasuryMessage(
        'INVOICE_REPAID',
        programId,
        { invoiceId: 'inv-1', releaseId: 'repay-1' },
        { version: 1 },
      );
      expect(await processMessage(late)).toBe('processed');
      expect(await readAvailability(programId)).toMatchObject({
        reserved: '0.00',
      });
    });
  });
});
