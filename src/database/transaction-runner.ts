import { Inject, Injectable, Logger } from '@nestjs/common';
import { delay } from '../common/async.js';
import { isRetryableTransactionError } from '../common/errors/database.errors.js';
import type { Env } from '../config/env.schema.js';
import { InjectEnv } from '../config/env.token.js';
import { DRIZZLE, type Database, type Transaction } from './database.tokens.js';

@Injectable()
export class TransactionRunner {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    @InjectEnv() private readonly env: Env,
  ) {}

  run<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    return inTransaction(this.db, work, this.env.DB_TX_RETRIES);
  }
}

const logger = new Logger('Transactions');

const RETRY_BASE_DELAY_MS = 10;
const RETRY_MAX_JITTER_MS = 10;

export async function inTransaction<T>(
  db: Database,
  fn: (tx: Transaction) => Promise<T>,
  retries: number,
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await db.transaction(fn, { isolationLevel: 'read committed' });
    } catch (error) {
      if (!isRetryableTransactionError(error) || attempt >= retries)
        throw error;
      const delayMs =
        RETRY_BASE_DELAY_MS * 2 ** attempt +
        Math.floor(Math.random() * RETRY_MAX_JITTER_MS);
      logger.warn(
        { attempt: attempt + 1, delayMs },
        'transaction retry scheduled',
      );
      await delay(delayMs);
    }
  }
}
