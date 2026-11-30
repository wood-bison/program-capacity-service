import type { ChangeSource } from '../../capacity/domain/models.js';
import { Injectable } from '@nestjs/common';
import {
  Counter,
  Gauge,
  Histogram,
  Registry,
  collectDefaultMetrics,
} from 'prom-client';

@Injectable()
export class MetricsService {
  readonly registry = new Registry();

  readonly httpRequestDuration = new Histogram({
    name: 'http_request_duration_seconds',
    help: 'HTTP request duration',
    labelNames: ['method', 'route', 'status'] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    registers: [this.registry],
  });

  readonly reservations = new Counter({
    name: 'capacity_reservations_total',
    help: 'Reservation requests by outcome (created, repeat or an error code)',
    labelNames: ['outcome'] as const,
    registers: [this.registry],
  });

  readonly releases = new Counter({
    name: 'capacity_releases_total',
    help: 'Release requests by source and outcome (created, repeat or an error code)',
    labelNames: ['source', 'outcome'] as const,
    registers: [this.registry],
  });

  readonly kafkaMessages = new Counter({
    name: 'capacity_kafka_messages_total',
    help: 'Treasury messages by type and outcome (processed, duplicate, dead-lettered, transient)',
    labelNames: ['type', 'outcome'] as const,
    registers: [this.registry],
  });

  readonly reconciliationDiscrepancies = new Counter({
    name: 'capacity_reconciliation_discrepancies_total',
    help: 'Reservations that differ between the service and a treasury snapshot without an automatic fix',
    labelNames: ['reason'] as const,
    registers: [this.registry],
  });

  readonly kafkaConsumerLastHeartbeat = new Gauge({
    name: 'capacity_kafka_consumer_last_heartbeat_seconds',
    help: 'Unix time of the last heartbeat the treasury consumer sent to its group',
    registers: [this.registry],
  });

  constructor() {
    collectDefaultMetrics({ register: this.registry });
  }

  countReservation(outcome: string): void {
    this.reservations.inc({ outcome });
  }

  countRelease(source: ChangeSource, outcome: string): void {
    this.releases.inc({ source, outcome });
  }
}
