import { Inject, Injectable } from '@nestjs/common';
import { Gauge } from 'prom-client';
import { withTimeout } from '../../common/async.js';
import { DRIZZLE, type Database } from '../../database/database.tokens.js';
import { MetricsService } from '../../observability/metrics/metrics.service.js';
import { OutboxRepository } from './outbox.repository.js';

const COUNT_TIMEOUT_MS = 1_000;

@Injectable()
export class OutboxBacklogMetric {
  constructor(
    @Inject(DRIZZLE) db: Database,
    outbox: OutboxRepository,
    metrics: MetricsService,
  ) {
    new Gauge({
      name: 'capacity_outbox_pending_events',
      help: 'Outbox events not yet published to Kafka (last known value while the database is down)',
      registers: [metrics.registry],
      async collect() {
        const pending = await withTimeout(
          outbox.countPending(db),
          COUNT_TIMEOUT_MS,
        ).catch(() => undefined);
        if (pending !== undefined) this.set(pending);
      },
    });
  }
}
