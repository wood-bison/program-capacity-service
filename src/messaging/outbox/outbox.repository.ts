import { Injectable } from '@nestjs/common';
import { asc, count, inArray, isNull, sql } from 'drizzle-orm';
import type { DbOrTx } from '../../database/database.tokens.js';
import { outbox } from '../../database/schema.js';

const PUBLISHER_LOCK_KEY = 784_221_902;

export type OutboxRow = typeof outbox.$inferSelect;

@Injectable()
export class OutboxRepository {
  async tryLockPublisher(db: DbOrTx): Promise<boolean> {
    const lock = await db.execute<{ locked: boolean }>(
      sql`select pg_try_advisory_lock(${PUBLISHER_LOCK_KEY}) as locked`,
    );
    return lock.rows[0]?.locked === true;
  }

  async unlockPublisher(db: DbOrTx): Promise<void> {
    await db.execute(sql`select pg_advisory_unlock(${PUBLISHER_LOCK_KEY})`);
  }

  async findPendingBatch(db: DbOrTx, limit: number): Promise<OutboxRow[]> {
    return db
      .select()
      .from(outbox)
      .where(isNull(outbox.publishedAt))
      .orderBy(asc(outbox.id))
      .limit(limit);
  }

  async countPending(db: DbOrTx): Promise<number> {
    const [row] = await db
      .select({ pending: count() })
      .from(outbox)
      .where(isNull(outbox.publishedAt));
    return row?.pending ?? 0;
  }

  async markPublished(db: DbOrTx, ids: readonly bigint[]): Promise<void> {
    await db
      .update(outbox)
      .set({ publishedAt: sql`now()` })
      .where(inArray(outbox.id, [...ids]));
  }
}
