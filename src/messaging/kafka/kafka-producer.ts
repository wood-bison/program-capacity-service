import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import type { Kafka, Message, Producer } from 'kafkajs';
import { withTimeout } from '../../common/async.js';
import { ACKS_ALL, BASE_PRODUCER_CONFIG, KAFKA } from './kafka.factory.js';

const SEND_RETRIES = 3;
const MAX_WAIT_FOR_SEND_MS = 5_000;
const MAX_WAIT_FOR_CONNECT_ON_SHUTDOWN_MS = 2_000;

export interface TopicMessages {
  topic: string;
  messages: Message[];
}

@Injectable()
export class KafkaProducer implements OnApplicationShutdown {
  private connecting: Promise<Producer> | undefined;

  constructor(@Inject(KAFKA) private readonly kafka: Kafka) {}

  async send(batch: TopicMessages[]): Promise<void> {
    const delivery = this.connect().then((producer) =>
      producer.sendBatch({ acks: ACKS_ALL, topicMessages: batch }),
    );
    await withTimeout(delivery, MAX_WAIT_FOR_SEND_MS, 'Kafka send timed out');
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.connecting === undefined) return;
    const producer = await withTimeout(
      this.connecting,
      MAX_WAIT_FOR_CONNECT_ON_SHUTDOWN_MS,
    ).catch(() => undefined);
    await producer?.disconnect();
  }

  private connect(): Promise<Producer> {
    this.connecting ??= this.connectNewProducer().catch((error: unknown) => {
      this.connecting = undefined;
      throw error;
    });
    return this.connecting;
  }

  private async connectNewProducer(): Promise<Producer> {
    const producer = this.kafka.producer({
      ...BASE_PRODUCER_CONFIG,
      maxInFlightRequests: 1,
      retry: { retries: SEND_RETRIES },
    });
    await producer.connect();
    return producer;
  }
}
