import { Injectable, Logger } from '@nestjs/common';
import type { Env } from '../../config/env.schema.js';
import { InjectEnv } from '../../config/env.token.js';
import type { RawMessage } from '../inbound/raw-message.js';
import { KafkaProducer } from './kafka-producer.js';

const MAX_DETAIL_LENGTH = 1000;

export const DLQ_HEADERS = {
  reason: 'x-dlq-reason',
  detail: 'x-dlq-detail',
  originalTopic: 'x-original-topic',
  originalPartition: 'x-original-partition',
  originalOffset: 'x-original-offset',
  failedAt: 'x-failed-at',
} as const;

export interface DeadLetter {
  message: RawMessage;
  reason: string;
  detail: string;
}

@Injectable()
export class DeadLetterPublisher {
  private readonly logger = new Logger(DeadLetterPublisher.name);

  constructor(
    private readonly producer: KafkaProducer,
    @InjectEnv() private readonly env: Env,
  ) {}

  async publish(letter: DeadLetter): Promise<void> {
    const { message } = letter;
    await this.producer.send([
      {
        topic: this.env.KAFKA_TOPIC_DLQ,
        messages: [
          {
            key: message.key,
            value: message.value,
            headers: {
              [DLQ_HEADERS.reason]: letter.reason,
              [DLQ_HEADERS.detail]: letter.detail.slice(0, MAX_DETAIL_LENGTH),
              [DLQ_HEADERS.originalTopic]: message.topic,
              [DLQ_HEADERS.originalPartition]: String(message.partition),
              [DLQ_HEADERS.originalOffset]: message.offset,
              [DLQ_HEADERS.failedAt]: new Date().toISOString(),
            },
          },
        ],
      },
    ]);
    this.logger.warn(
      {
        reason: letter.reason,
        topic: message.topic,
        partition: message.partition,
        offset: message.offset,
      },
      'treasury message dead-lettered',
    );
  }
}
