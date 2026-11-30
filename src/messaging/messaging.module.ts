import { Module } from '@nestjs/common';
import { CapacityModule } from '../capacity/capacity.module.js';
import type { Env } from '../config/env.schema.js';
import { ENV } from '../config/env.token.js';
import { InvoiceRepaidHandler } from './inbound/handlers/invoice-repaid.handler.js';
import { ProgramReconciliationHandler } from './inbound/handlers/program-reconciliation.handler.js';
import { ProgramUpsertedHandler } from './inbound/handlers/program-upserted.handler.js';
import { MessageProcessor } from './inbound/message.processor.js';
import { ProcessedMessageRepository } from './inbound/processed-message.repository.js';
import { DeadLetterPublisher } from './kafka/dead-letter.publisher.js';
import { KafkaProducer } from './kafka/kafka-producer.js';
import { createKafka } from './kafka/kafka.factory.js';
import { KAFKA } from './kafka/kafka.factory.js';
import { TreasuryConsumer } from './kafka/treasury.consumer.js';
import { OutboxBacklogMetric } from './outbox/outbox-backlog.metric.js';
import { OutboxPublisher } from './outbox/outbox.publisher.js';
import { OutboxRepository } from './outbox/outbox.repository.js';
import { RetentionCleaner } from './retention/retention.cleaner.js';
import { RetentionRepository } from './retention/retention.repository.js';

@Module({
  imports: [CapacityModule],
  providers: [
    {
      provide: KAFKA,
      inject: [ENV],
      useFactory: (env: Env) => createKafka(env),
    },
    ProgramUpsertedHandler,
    InvoiceRepaidHandler,
    ProgramReconciliationHandler,
    ProcessedMessageRepository,
    KafkaProducer,
    DeadLetterPublisher,
    MessageProcessor,
    TreasuryConsumer,
    OutboxRepository,
    OutboxPublisher,
    OutboxBacklogMetric,
    RetentionRepository,
    RetentionCleaner,
  ],
})
export class MessagingModule {}
