import { eq } from 'drizzle-orm';
import type { Message } from 'kafkajs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../../src/database/migrator.js';
import { outbox } from '../../src/database/schema.js';
import type {
  KafkaProducer,
  TopicMessages,
} from '../../src/messaging/kafka/kafka-producer.js';
import { OutboxPublisher } from '../../src/messaging/outbox/outbox.publisher.js';
import { OutboxRepository } from '../../src/messaging/outbox/outbox.repository.js';
import { createTestEnv } from '../support/config.js';
import { openTestDb, uniqueId, type TestDb } from '../support/db.js';

type Send = (batch: TopicMessages[]) => Promise<void>;

async function drainOutbox(publisher: OutboxPublisher): Promise<void> {
  while ((await publisher.publishBatch()) > 0);
}

const messagesWithKey = (batch: TopicMessages[], key: string): Message[] =>
  batch
    .flatMap((topic) => topic.messages)
    .filter((message) => message.key === key);

const bodyOf = (message: Message) =>
  JSON.parse(String(message.value)) as { eventId: string; n: number };

const headerOf = (message: Message, name: string) =>
  message.headers?.[name]?.toString();

describe('OutboxPublisher (real Postgres)', () => {
  let testDb: TestDb;

  const createPublisher = (send: Send): OutboxPublisher =>
    new OutboxPublisher(
      testDb.pool,
      new OutboxRepository(),
      { send } as unknown as KafkaProducer,
      createTestEnv({ KAFKA_ENABLED: false }),
    );

  const readRowsByKey = (key: string) =>
    testDb.db.select().from(outbox).where(eq(outbox.key, key));

  beforeAll(async () => {
    testDb = openTestDb();
    await runMigrations(testDb.pool);
  });

  afterAll(async () => {
    await testDb.close();
  });

  it('publishes pending events in id order and marks them as published', async () => {
    const key = uniqueId('prg-outbox');
    await testDb.db.insert(outbox).values([
      { topic: 'capacity.events', key, payload: { n: 1 } },
      { topic: 'capacity.events', key, payload: { n: 2 } },
    ]);
    const sent: Message[] = [];
    await drainOutbox(
      createPublisher(async (batch) => {
        sent.push(...messagesWithKey(batch, key));
      }),
    );

    expect(sent.map(bodyOf).map((body) => body.n)).toEqual([1, 2]);
    expect(sent.map((message) => headerOf(message, 'x-event-id'))).toEqual(
      sent.map((message) => bodyOf(message).eventId),
    );
    expect(Number(bodyOf(sent[1]!).eventId)).toBeGreaterThan(
      Number(bodyOf(sent[0]!).eventId),
    );
    const rows = await readRowsByKey(key);
    expect(rows.every((row) => row.publishedAt !== null)).toBe(true);
  });

  it('sends each event once when two publishers run at the same time', async () => {
    const key = uniqueId('prg-outbox');
    await testDb.db.insert(outbox).values(
      Array.from({ length: 5 }, (_, n) => ({
        topic: 'capacity.events',
        key,
        payload: { n },
        correlationId: 'req-1',
      })),
    );
    const sent: Message[] = [];
    const slowSend: Send = async (batch) => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      sent.push(...messagesWithKey(batch, key));
    };
    await Promise.all([
      drainOutbox(createPublisher(slowSend)),
      drainOutbox(createPublisher(slowSend)),
    ]);
    await drainOutbox(createPublisher(slowSend));

    expect(sent.map(bodyOf).map((body) => body.n)).toEqual([0, 1, 2, 3, 4]);
    expect(
      sent.every(
        (message) => headerOf(message, 'x-correlation-id') === 'req-1',
      ),
    ).toBe(true);
  });

  it('keeps events pending when Kafka fails, and sends them on the next run', async () => {
    const key = uniqueId('prg-outbox');
    await testDb.db
      .insert(outbox)
      .values({ topic: 'capacity.events', key, payload: { n: 3 } });
    const failingPublisher = createPublisher(async () => {
      throw new Error('broker not available');
    });
    await expect(failingPublisher.publishBatch()).rejects.toThrow(
      'broker not available',
    );
    const [pending] = await readRowsByKey(key);
    expect(pending!.publishedAt).toBeNull();

    const delivered: Message[] = [];
    await drainOutbox(
      createPublisher(async (batch) => {
        delivered.push(...messagesWithKey(batch, key));
      }),
    );
    expect(delivered).toHaveLength(1);
    const [published] = await readRowsByKey(key);
    expect(published!.publishedAt).not.toBeNull();
  });
});
