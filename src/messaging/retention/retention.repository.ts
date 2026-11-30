import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { DbOrTx } from '../../database/database.tokens.js';
import { outbox, processedMessages } from '../../database/schema.js';

@Injectable()
export class RetentionRepository {
  deletePublishedEvents(db: DbOrTx, before: Date, limit: number) {
    return deleteOlderThan(
      db,
      outbox,
      outbox.id,
      outbox.publishedAt,
      before,
      limit,
    );
  }

  deleteProcessedMessages(db: DbOrTx, before: Date, limit: number) {
    return deleteOlderThan(
      db,
      processedMessages,
      processedMessages.messageId,
      processedMessages.processedAt,
      before,
      limit,
    );
  }
}

async function deleteOlderThan(
  db: DbOrTx,
  table: PgTable,
  key: PgColumn,
  time: PgColumn,
  before: Date,
  limit: number,
): Promise<number> {
  const result = await db.execute(sql`
    delete from ${table} where ${key} in (
      select ${key} from ${table} where ${time} < ${before.toISOString()} limit ${limit}
    )`);
  return result.rowCount ?? 0;
}
