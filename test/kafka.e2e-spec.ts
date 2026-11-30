import type { INestApplication } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import {
  Kafka,
  logLevel,
  type Consumer,
  type KafkaMessage,
  type RecordMetadata,
} from 'kafkajs';
import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { outbox, programs } from '../src/database/schema.js';
import { replayDeadLetters } from '../src/messaging/kafka/dead-letter.replay.js';
import { authHeader } from './support/auth.js';
import {
  createCapacityClient,
  type CapacityClient,
} from './support/capacity-client.js';
import { openTestDb, uniqueId, type TestDb } from './support/db.js';
import { TEST_TOPICS } from './support/kafka-container.js';
import { buildTreasuryMessage } from './support/kafka-messages.js';
import { createTestApp } from './support/test-app.js';

const SERVICE_GROUP_ID = 'capacity-service-e2e';
const EVENTUALLY = { timeout: 20_000, interval: 200 };

interface TopicReader {
  consumer: Consumer;
  messages: KafkaMessage[];
}

async function readTopicFromStart(
  kafka: Kafka,
  topic: string,
): Promise<TopicReader> {
  const messages: KafkaMessage[] = [];
  const consumer = kafka.consumer({ groupId: uniqueId('e2e-reader') });
  await consumer.connect();
  await consumer.subscribe({ topics: [topic], fromBeginning: true });
  await consumer.run({
    eachMessage: async ({ message }) => {
      messages.push(message);
    },
  });
  return { consumer, messages };
}

const headerOf = (message: KafkaMessage, name: string) =>
  message.headers?.[name]?.toString();

const bodyOf = (message: KafkaMessage) =>
  JSON.parse(message.value!.toString()) as Record<string, unknown>;

describe('Kafka end to end (real broker)', () => {
  let kafka: Kafka;
  let app: INestApplication;
  let api: CapacityClient;
  let testDb: TestDb;
  let events: TopicReader;
  let deadLetters: TopicReader;

  const sendTreasuryMessage = async (
    message: Record<string, unknown>,
    key = String(message.programId),
  ): Promise<RecordMetadata> => {
    const producer = kafka.producer({ allowAutoTopicCreation: false });
    await producer.connect();
    try {
      const [metadata] = await producer.send({
        topic: TEST_TOPICS.treasury.topic,
        messages: [{ key, value: JSON.stringify(message) }],
      });
      return metadata!;
    } finally {
      await producer.disconnect();
    }
  };

  const committedOffset = async (partition: number): Promise<bigint> => {
    const admin = kafka.admin();
    await admin.connect();
    try {
      const [topicOffsets] = await admin.fetchOffsets({
        groupId: SERVICE_GROUP_ID,
        topics: [TEST_TOPICS.treasury.topic],
      });
      const committed = topicOffsets!.partitions.find(
        (item) => item.partition === partition,
      );
      return BigInt(committed?.offset ?? '-1');
    } finally {
      await admin.disconnect();
    }
  };

  const findEvent = (predicate: (body: Record<string, unknown>) => boolean) =>
    events.messages.find((message) => predicate(bodyOf(message)));

  const findDeadLetter = (text: string) =>
    deadLetters.messages.find((message) =>
      message.value?.toString().includes(text),
    );

  beforeAll(async () => {
    const brokers = inject('kafkaBrokers');
    kafka = new Kafka({ clientId: 'e2e', brokers, logLevel: logLevel.NOTHING });
    app = await createTestApp({
      env: {
        KAFKA_ENABLED: 'true',
        KAFKA_BROKERS: brokers.join(','),
        KAFKA_GROUP_ID: SERVICE_GROUP_ID,
      },
    });
    api = createCapacityClient(app);
    testDb = openTestDb();
    [events, deadLetters] = await Promise.all([
      readTopicFromStart(kafka, TEST_TOPICS.events.topic),
      readTopicFromStart(kafka, TEST_TOPICS.dlq.topic),
    ]);
  });

  afterAll(async () => {
    await Promise.all([
      events?.consumer.disconnect(),
      deadLetters?.consumer.disconnect(),
    ]);
    await app?.close();
    await testDb?.close();
  });

  it('takes a treasury message through topic, consumer, database, offset commit, outbox and events topic', async () => {
    const programId = uniqueId('prg-full-path');
    const message = buildTreasuryMessage(
      'PROGRAM_UPSERTED',
      programId,
      { limit: { amount: '1000.00', currency: 'USD' }, status: 'ACTIVE' },
      { version: 1 },
    );

    const sent = await sendTreasuryMessage(message);

    await vi.waitFor(async () => {
      const [program] = await testDb.db
        .select()
        .from(programs)
        .where(eq(programs.id, programId));
      expect(program).toMatchObject({ limitMinor: 1000_00n, status: 'ACTIVE' });
    }, EVENTUALLY);

    await vi.waitFor(async () => {
      expect(await committedOffset(sent.partition)).toBeGreaterThan(
        BigInt(sent.baseOffset!),
      );
    }, EVENTUALLY);

    await vi.waitFor(async () => {
      const [row] = await testDb.db
        .select()
        .from(outbox)
        .where(eq(outbox.key, programId));
      expect(row).toMatchObject({ correlationId: message.messageId });
      expect(row!.publishedAt).not.toBeNull();
    }, EVENTUALLY);

    await vi.waitFor(() => {
      const event = findEvent((body) => body.programId === programId);
      expect(event).toBeDefined();
      expect(event!.key?.toString()).toBe(programId);
      expect(headerOf(event!, 'x-event-id')).toBe(bodyOf(event!).eventId);
      expect(headerOf(event!, 'x-correlation-id')).toBe(message.messageId);
      expect(bodyOf(event!)).toMatchObject({
        type: 'PROGRAM_UPDATED',
        version: '1',
        limit: { amount: '1000.00', currency: 'USD' },
      });
    }, EVENTUALLY);
  });

  it('publishes a reservation event with the request id as correlation id', async () => {
    const invoiceId = uniqueId('inv-kafka');
    await api
      .reserve('prg-usd-1', { invoiceId, amount: '10.00', currency: 'USD' })
      .set({ ...authHeader(), 'x-request-id': 'req-kafka-e2e' })
      .expect(201);

    await vi.waitFor(() => {
      const event = findEvent((body) => body.invoiceId === invoiceId);
      expect(event).toBeDefined();
      expect(headerOf(event!, 'x-correlation-id')).toBe('req-kafka-e2e');
      expect(bodyOf(event!)).toMatchObject({ type: 'RESERVATION_CREATED' });
    }, EVENTUALLY);
  });

  it('dead-letters an early repayment and applies it after a replay', async () => {
    const invoiceId = uniqueId('inv-late');
    await sendTreasuryMessage(
      buildTreasuryMessage('INVOICE_REPAID', 'prg-usd-1', {
        invoiceId,
        releaseId: uniqueId('repay'),
      }),
    );
    await vi.waitFor(() => {
      const letter = findDeadLetter(invoiceId);
      expect(letter).toBeDefined();
      expect(headerOf(letter!, 'x-dlq-reason')).toBe('RESERVATION_NOT_FOUND');
    }, EVENTUALLY);

    await api
      .reserve('prg-usd-1', { invoiceId, amount: '5.00', currency: 'USD' })
      .expect(201);
    const result = await replayDeadLetters(kafka, {
      dlqTopic: TEST_TOPICS.dlq.topic,
      reason: 'RESERVATION_NOT_FOUND',
      groupId: uniqueId('replay'),
    });
    expect(result.replayed).toBeGreaterThanOrEqual(1);

    await vi.waitFor(async () => {
      const response = await api.getReservation('prg-usd-1', invoiceId);
      expect(response.body).toMatchObject({
        status: 'RELEASED',
        closeReason: 'REPAID',
      });
    }, EVENTUALLY);
  });

  it('refuses to replay letters that would fail again', async () => {
    await expect(
      replayDeadLetters(kafka, {
        dlqTopic: TEST_TOPICS.dlq.topic,
        reason: 'INVALID_JSON',
      }),
    ).rejects.toThrow('fail the same way again');
  });

  it('dead-letters a message whose key is not its programId', async () => {
    const message = buildTreasuryMessage(
      'PROGRAM_UPSERTED',
      uniqueId('prg-key'),
      { limit: { amount: '1.00', currency: 'USD' }, status: 'ACTIVE' },
      { version: 1 },
    );
    await sendTreasuryMessage(message, 'another-key');

    await vi.waitFor(() => {
      const letter = findDeadLetter(String(message.messageId));
      expect(letter).toBeDefined();
      expect(headerOf(letter!, 'x-dlq-reason')).toBe('KEY_MISMATCH');
    }, EVENTUALLY);
  });
});
