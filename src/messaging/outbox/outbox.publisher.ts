import {
  Inject,
  Injectable,
  Logger,
  type BeforeApplicationShutdown,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool, PoolClient } from 'pg';
import { errorMessage } from '../../common/errors/error-message.js';
import { PeriodicTask } from '../../common/periodic-task.js';
import type { Env } from '../../config/env.schema.js';
import { InjectEnv } from '../../config/env.token.js';
import { PG_POOL, type Database } from '../../database/database.tokens.js';
import * as schema from '../../database/schema.js';
import { KafkaProducer, type TopicMessages } from '../kafka/kafka-producer.js';
import { OutboxRepository, type OutboxRow } from './outbox.repository.js';

const BATCH_SIZE = 100;
const POLL_INTERVAL_MS = 1_000;
const MAX_WAIT_ON_SHUTDOWN_MS = 5_000;

@Injectable()
export class OutboxPublisher
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly logger = new Logger(OutboxPublisher.name);
  private readonly polling = new PeriodicTask({
    intervalMs: POLL_INTERVAL_MS,
    runOnce: () => this.publishUntilEmpty(),
    onError: (error) =>
      this.logger.warn({ err: errorMessage(error) }, 'outbox publish failed'),
  });

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly outbox: OutboxRepository,
    private readonly producer: KafkaProducer,
    @InjectEnv() private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    if (this.env.KAFKA_ENABLED) this.polling.start({ runNow: false });
  }

  async beforeApplicationShutdown(): Promise<void> {
    const { finishedInTime } = await this.polling.stop(MAX_WAIT_ON_SHUTDOWN_MS);
    if (!finishedInTime) {
      this.logger.warn(
        'outbox batch still running at shutdown, it will repeat',
      );
    }
  }

  async publishBatch(): Promise<number> {
    const published = await this.withPublisherSessionLock((db) =>
      this.publishPending(db),
    );
    return published ?? 0;
  }

  private async publishUntilEmpty(): Promise<void> {
    let published = BATCH_SIZE;
    while (published === BATCH_SIZE && !this.polling.isStopped) {
      published = await this.publishBatch();
    }
  }

  private async withPublisherSessionLock<T>(
    work: (db: Database) => Promise<T>,
  ): Promise<T | undefined> {
    const client = await this.pool.connect();
    const db: Database = drizzle({ client, schema });
    let isLockReleased = true;
    try {
      if (!(await this.outbox.tryLockPublisher(db))) return undefined;
      isLockReleased = false;
      try {
        return await work(db);
      } finally {
        isLockReleased = await this.outbox.unlockPublisher(db).then(
          () => true,
          () => false,
        );
      }
    } finally {
      releaseOrDestroy(client, isLockReleased);
    }
  }

  private async publishPending(db: Database): Promise<number> {
    const rows = await this.outbox.findPendingBatch(db, BATCH_SIZE);
    if (rows.length === 0) return 0;
    await this.producer.send(toTopicMessages(rows));
    await this.outbox.markPublished(
      db,
      rows.map((row) => row.id),
    );
    this.logger.log({ count: rows.length }, 'outbox events published');
    return rows.length;
  }
}

function releaseOrDestroy(client: PoolClient, isLockReleased: boolean): void {
  client.release(
    isLockReleased ? undefined : new Error('publisher lock not released'),
  );
}

function toTopicMessages(rows: OutboxRow[]): TopicMessages[] {
  const byTopic = new Map<string, TopicMessages>();
  for (const row of rows) {
    const eventId = row.id.toString();
    const group = byTopic.get(row.topic) ?? { topic: row.topic, messages: [] };
    byTopic.set(row.topic, group);
    group.messages.push({
      key: row.key,
      value: JSON.stringify({ eventId, ...row.payload }),
      headers: {
        'x-event-id': eventId,
        ...(row.correlationId === null
          ? {}
          : { 'x-correlation-id': row.correlationId }),
      },
    });
  }
  return [...byTopic.values()];
}
