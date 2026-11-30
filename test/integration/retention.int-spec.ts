import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../../src/database/migrator.js';
import { outbox, processedMessages } from '../../src/database/schema.js';
import { RetentionCleaner } from '../../src/messaging/retention/retention.cleaner.js';
import { RetentionRepository } from '../../src/messaging/retention/retention.repository.js';
import { createTestEnv } from '../support/config.js';
import { openTestDb, uniqueId, type TestDb } from '../support/db.js';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('RetentionCleaner (real Postgres)', () => {
  let testDb: TestDb;

  beforeAll(async () => {
    testDb = openTestDb();
    await runMigrations(testDb.pool);
  });

  afterAll(async () => {
    await testDb.close();
  });

  it('deletes old published events and old message ids, and keeps the rest', async () => {
    const key = uniqueId('prg-retention');
    const longAgo = new Date(Date.now() - 30 * DAY_MS);
    await testDb.db.insert(outbox).values([
      {
        topic: 'capacity.events',
        key,
        payload: { age: 'old' },
        publishedAt: longAgo,
      },
      {
        topic: 'capacity.events',
        key,
        payload: { age: 'new' },
        publishedAt: new Date(),
      },
      { topic: 'capacity.events', key, payload: { age: 'pending' } },
    ]);
    const oldMessageId = uniqueId('msg-old');
    const newMessageId = uniqueId('msg-new');
    await testDb.db.insert(processedMessages).values([
      { messageId: oldMessageId, topic: 't', processedAt: longAgo },
      { messageId: newMessageId, topic: 't' },
    ]);

    const cleaner = new RetentionCleaner(
      testDb.db,
      new RetentionRepository(),
      createTestEnv({
        OUTBOX_RETENTION_DAYS: 7,
        PROCESSED_MESSAGES_RETENTION_DAYS: 14,
      }),
    );
    await cleaner.cleanUp();

    const events = await testDb.db.execute<{ age: string }>(
      sql`select payload->>'age' as age from outbox where key = ${key} order by id`,
    );
    expect(events.rows.map((row) => row.age)).toEqual(['new', 'pending']);
    const ids = await testDb.db.execute<{ message_id: string }>(
      sql`select message_id from processed_messages where message_id in (${oldMessageId}, ${newMessageId})`,
    );
    expect(ids.rows.map((row) => row.message_id)).toEqual([newMessageId]);
  });
});
