import {
  Inject,
  Injectable,
  Logger,
  type BeforeApplicationShutdown,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { errorMessage } from '../../common/errors/error-message.js';
import { PeriodicTask } from '../../common/periodic-task.js';
import { MS_PER_DAY, MS_PER_HOUR } from '../../common/time.js';
import type { Env } from '../../config/env.schema.js';
import { InjectEnv } from '../../config/env.token.js';
import { DRIZZLE, type Database } from '../../database/database.tokens.js';
import { RetentionRepository } from './retention.repository.js';

const DELETE_BATCH_SIZE = 5_000;
const MAX_WAIT_ON_SHUTDOWN_MS = 5_000;

export interface DeletedRows {
  events: number;
  messageIds: number;
}

@Injectable()
export class RetentionCleaner
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly logger = new Logger(RetentionCleaner.name);
  private readonly hourly = new PeriodicTask({
    intervalMs: MS_PER_HOUR,
    runOnce: () => this.cleanUpAndLog(),
    onError: (error) =>
      this.logger.warn({ err: errorMessage(error) }, 'clean-up failed'),
  });

  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly retention: RetentionRepository,
    @InjectEnv() private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    this.hourly.start({ runNow: true });
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.hourly.stop(MAX_WAIT_ON_SHUTDOWN_MS);
  }

  async cleanUp(now = new Date()): Promise<DeletedRows> {
    const daysAgo = (days: number) =>
      new Date(now.getTime() - days * MS_PER_DAY);
    const events = await this.deleteInBatches((limit) =>
      this.retention.deletePublishedEvents(
        this.db,
        daysAgo(this.env.OUTBOX_RETENTION_DAYS),
        limit,
      ),
    );
    const messageIds = await this.deleteInBatches((limit) =>
      this.retention.deleteProcessedMessages(
        this.db,
        daysAgo(this.env.PROCESSED_MESSAGES_RETENTION_DAYS),
        limit,
      ),
    );
    return { events, messageIds };
  }

  private async cleanUpAndLog(): Promise<void> {
    const deleted = await this.cleanUp();
    if (deleted.events + deleted.messageIds > 0) {
      this.logger.log(deleted, 'old rows deleted');
    }
  }

  private async deleteInBatches(
    deleteBatch: (limit: number) => Promise<number>,
  ): Promise<number> {
    let total = 0;
    let deleted = DELETE_BATCH_SIZE;
    while (deleted === DELETE_BATCH_SIZE && !this.hourly.isStopped) {
      deleted = await deleteBatch(DELETE_BATCH_SIZE);
      total += deleted;
    }
    return total;
  }
}
