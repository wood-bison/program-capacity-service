import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { DomainError } from '../../src/common/errors/domain-error.js';
import type { Database } from '../../src/database/database.tokens.js';
import { runMigrations } from '../../src/database/migrator.js';
import { TransactionRunner } from '../../src/database/transaction-runner.js';
import { ProcessedMessageRepository } from '../../src/messaging/inbound/processed-message.repository.js';
import * as schema from '../../src/database/schema.js';
import type { InboundHandler } from '../../src/messaging/inbound/inbound-handler.js';
import type { InvoiceRepaidHandler } from '../../src/messaging/inbound/handlers/invoice-repaid.handler.js';
import type { ProgramReconciliationHandler } from '../../src/messaging/inbound/handlers/program-reconciliation.handler.js';
import type { ProgramUpsertedHandler } from '../../src/messaging/inbound/handlers/program-upserted.handler.js';
import {
  MessageProcessor,
  TransientProcessingError,
} from '../../src/messaging/inbound/message.processor.js';
import type {
  DeadLetter,
  DeadLetterPublisher,
} from '../../src/messaging/kafka/dead-letter.publisher.js';
import { MetricsService } from '../../src/observability/metrics/metrics.service.js';
import { createTestEnv } from '../support/config.js';
import { openTestDb, type TestDb } from '../support/db.js';
import {
  buildKafkaRecord,
  buildTreasuryMessage,
} from '../support/kafka-messages.js';

const config = createTestEnv({ DB_TX_RETRIES: 2 });

function buildRepaidMessage(envelopeOverrides: Record<string, unknown> = {}) {
  return buildTreasuryMessage(
    'INVOICE_REPAID',
    'prg-1',
    { invoiceId: 'inv-1' },
    envelopeOverrides,
  );
}

describe('MessageProcessor (real Postgres)', () => {
  let testDb: TestDb;
  const deadLetters: DeadLetter[] = [];
  const deadLetterPublisher = {
    publish: vi.fn(async (deadLetter: DeadLetter) => {
      deadLetters.push(deadLetter);
    }),
  } as unknown as DeadLetterPublisher;
  const handleInvoiceRepaid = vi.fn(
    async (
      _tx: unknown,
      _envelope: unknown,
      payload: { invoiceId: string },
    ): Promise<void> => {
      if (payload.invoiceId === 'throws-domain-error') {
        throw new DomainError(
          'RESERVATION_NOT_FOUND',
          'not_found',
          'no reservation',
        );
      }
      if (payload.invoiceId === 'throws-type-error')
        throw new TypeError('undefined is not a function');
    },
  );
  const handler: InboundHandler<{ invoiceId: string }> = {
    type: 'INVOICE_REPAID',
    payloadSchema: z.strictObject({ invoiceId: z.string() }),
    handle: handleInvoiceRepaid,
  };
  let processor: MessageProcessor;

  const rejectingHandler = (type: InboundHandler['type']): InboundHandler => ({
    type,
    payloadSchema: z.never(),
    handle: async () => undefined,
  });

  const createProcessor = (
    db: Database,
    deadLetters: DeadLetterPublisher,
  ): MessageProcessor =>
    new MessageProcessor(
      new TransactionRunner(db, config),
      new ProcessedMessageRepository(),
      deadLetters,
      new MetricsService(),
      rejectingHandler('PROGRAM_UPSERTED') as unknown as ProgramUpsertedHandler,
      handler as unknown as InvoiceRepaidHandler,
      rejectingHandler(
        'PROGRAM_RECONCILIATION',
      ) as unknown as ProgramReconciliationHandler,
    );

  const countProcessedRows = async (messageId: unknown) =>
    (
      await testDb.db
        .select()
        .from(schema.processedMessages)
        .where(eq(schema.processedMessages.messageId, String(messageId)))
    ).length;

  beforeAll(async () => {
    testDb = openTestDb();
    await runMigrations(testDb.pool);
    processor = createProcessor(testDb.db, deadLetterPublisher);
  });

  afterAll(async () => {
    await testDb.close();
  });

  it('processes a valid message once and skips a duplicate', async () => {
    const message = buildRepaidMessage();
    handleInvoiceRepaid.mockClear();
    expect(await processor.process(buildKafkaRecord(message))).toBe(
      'processed',
    );
    expect(await processor.process(buildKafkaRecord(message))).toBe(
      'duplicate',
    );
    expect(handleInvoiceRepaid).toHaveBeenCalledTimes(1);
    expect(await countProcessedRows(message.messageId)).toBe(1);
  });

  it.each([
    ['invalid JSON', '{oops', 'INVALID_JSON'],
    [
      'an invalid envelope',
      buildRepaidMessage({ occurredAt: 'yesterday' }),
      'INVALID_ENVELOPE',
    ],
    [
      'an unknown envelope field',
      buildRepaidMessage({ extra: true }),
      'INVALID_ENVELOPE',
    ],
    [
      'a payload of another type',
      buildRepaidMessage({ type: 'PROGRAM_UPSERTED' }),
      'INVALID_PAYLOAD',
    ],
    [
      'an invalid payload',
      buildRepaidMessage({ payload: { invoiceId: 7 } }),
      'INVALID_PAYLOAD',
    ],
  ])('sends a message with %s to the DLQ', async (_name, message, reason) => {
    deadLetters.length = 0;
    expect(await processor.process(buildKafkaRecord(message))).toBe(
      'dead-lettered',
    );
    expect(deadLetters[0]!.reason).toBe(reason);
  });

  it('sends a message whose key is not the programId to the DLQ', async () => {
    deadLetters.length = 0;
    const record = {
      ...buildKafkaRecord(buildRepaidMessage()),
      key: Buffer.from('another-program'),
    };
    expect(await processor.process(record)).toBe('dead-lettered');
    expect(deadLetters[0]!.reason).toBe('KEY_MISMATCH');
  });

  it('fails without a dedupe row when the DLQ itself cannot be written', async () => {
    const brokenDlqProcessor = createProcessor(testDb.db, {
      publish: async () => {
        throw new Error('dlq unavailable');
      },
    } as unknown as DeadLetterPublisher);
    const message = buildRepaidMessage({
      payload: { invoiceId: 'throws-domain-error' },
    });
    const outcome = brokenDlqProcessor.process(buildKafkaRecord(message));
    await expect(outcome).rejects.toThrow('dlq unavailable');
    await expect(outcome).rejects.not.toBeInstanceOf(TransientProcessingError);
    expect(await countProcessedRows(message.messageId)).toBe(0);
  });

  it('sends a business failure to the DLQ and rolls back the dedupe row', async () => {
    deadLetters.length = 0;
    const message = buildRepaidMessage({
      payload: { invoiceId: 'throws-domain-error' },
    });
    expect(await processor.process(buildKafkaRecord(message))).toBe(
      'dead-lettered',
    );
    expect(deadLetters[0]!.reason).toBe('RESERVATION_NOT_FOUND');
    expect(await countProcessedRows(message.messageId)).toBe(0);
  });

  it('sends an unexpected error to the DLQ instead of blocking the partition', async () => {
    deadLetters.length = 0;
    const message = buildRepaidMessage({
      payload: { invoiceId: 'throws-type-error' },
    });
    expect(await processor.process(buildKafkaRecord(message))).toBe(
      'dead-lettered',
    );
    expect(deadLetters[0]!.reason).toBe('UNEXPECTED_ERROR');
  });

  it('throws a transient error and skips the DLQ when the database is unreachable', async () => {
    deadLetters.length = 0;
    const unreachablePool = new Pool({
      connectionString: 'postgres://x:y@127.0.0.1:1/none',
      connectionTimeoutMillis: 500,
    });
    const offlineProcessor = createProcessor(
      drizzle({ client: unreachablePool, schema }),
      deadLetterPublisher,
    );
    await expect(
      offlineProcessor.process(buildKafkaRecord(buildRepaidMessage())),
    ).rejects.toBeInstanceOf(TransientProcessingError);
    expect(deadLetters).toHaveLength(0);
    await unreachablePool.end();
  });
});
