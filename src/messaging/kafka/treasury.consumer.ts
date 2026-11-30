import {
  Inject,
  Injectable,
  Logger,
  type BeforeApplicationShutdown,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import type { Consumer, EachMessagePayload, Kafka } from 'kafkajs';
import { delay, withTimeout } from '../../common/async.js';
import { errorMessage } from '../../common/errors/error-message.js';
import type { Env } from '../../config/env.schema.js';
import { InjectEnv } from '../../config/env.token.js';
import { MetricsService } from '../../observability/metrics/metrics.service.js';
import {
  MessageProcessor,
  TransientProcessingError,
} from '../inbound/message.processor.js';
import type { RawMessage } from '../inbound/raw-message.js';
import { nextOffsetOf } from './kafka.factory.js';
import { KAFKA } from './kafka.factory.js';

const BASE_BACKOFF_MS = 250;
const MAX_BACKOFF_EXPONENT = 10;
const MAX_BACKOFF_MS = 30_000;
const FETCH_MAX_WAIT_MS = 1_000;
const SESSION_TIMEOUT_MS = 30_000;
const HEARTBEAT_INTERVAL_MS = 3_000;
const MAX_WAIT_FOR_STOP_MS = 8_000;

@Injectable()
export class TreasuryConsumer
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly logger = new Logger(TreasuryConsumer.name);
  private consumer: Consumer | undefined;
  private readonly shutdownStarted = new AbortController();

  constructor(
    @Inject(KAFKA) private readonly kafka: Kafka,
    private readonly processor: MessageProcessor,
    @InjectEnv() private readonly env: Env,
    private readonly metrics: MetricsService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.env.KAFKA_ENABLED) {
      this.logger.warn({ kafkaEnabled: false }, 'kafka consumer disabled');
      return;
    }
    void this.startWithRetry();
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.shutdownStarted.abort();
    const consumer = this.takeConsumer();
    if (consumer !== undefined) await this.stop(consumer);
  }

  private async stop(consumer: Consumer): Promise<void> {
    try {
      await withTimeout(
        consumer.disconnect(),
        MAX_WAIT_FOR_STOP_MS,
        'kafka consumer did not stop in time',
      );
      this.logger.log('kafka consumer stopped');
    } catch (error) {
      this.logger.warn(
        { err: errorMessage(error) },
        'kafka consumer stop failed',
      );
    }
  }

  private async startWithRetry(): Promise<void> {
    for (let attempt = 0; !this.shutdownStarted.signal.aborted; attempt += 1) {
      try {
        await this.start();
        return;
      } catch (error) {
        const delayMs = backoffDelayMs(attempt);
        this.logger.error(
          { err: errorMessage(error), delayMs },
          'kafka consumer start failed',
        );
        await this.disconnectQuietly();
        await delay(delayMs, { signal: this.shutdownStarted.signal });
      }
    }
  }

  private async restartAfterCrash(): Promise<void> {
    await this.disconnectQuietly();
    await this.startWithRetry();
  }

  private async disconnectQuietly(): Promise<void> {
    await this.takeConsumer()
      ?.disconnect()
      .catch(() => undefined);
  }

  private takeConsumer(): Consumer | undefined {
    const consumer = this.consumer;
    this.consumer = undefined;
    return consumer;
  }

  private async start(): Promise<void> {
    const consumer = this.kafka.consumer({
      groupId: this.env.KAFKA_GROUP_ID,
      allowAutoTopicCreation: false,
      maxWaitTimeInMs: FETCH_MAX_WAIT_MS,
      sessionTimeout: SESSION_TIMEOUT_MS,
      heartbeatInterval: HEARTBEAT_INTERVAL_MS,
    });
    this.consumer = consumer;
    this.trackConsumerState(consumer);
    await consumer.connect();
    await consumer.subscribe({
      topics: [this.env.KAFKA_TOPIC_TREASURY],
      fromBeginning: true,
    });
    await consumer.run({
      autoCommit: false,
      partitionsConsumedConcurrently: this.env.KAFKA_PARTITIONS_CONCURRENCY,
      eachMessage: (payload) => this.processAndCommit(consumer, payload),
    });
    this.logger.log('kafka consumer started');
  }

  private trackConsumerState(consumer: Consumer): void {
    const { HEARTBEAT, CRASH } = consumer.events;
    consumer.on(HEARTBEAT, (event) =>
      this.metrics.kafkaConsumerLastHeartbeat.set(event.timestamp / 1000),
    );
    consumer.on(CRASH, (event) => {
      const willRestartItself = event.payload.restart;
      this.logger.error(
        { err: errorMessage(event.payload.error), willRestartItself },
        'kafka consumer crashed',
      );
      if (!willRestartItself && !this.shutdownStarted.signal.aborted) {
        void this.restartAfterCrash();
      }
    });
  }

  private async processAndCommit(
    consumer: Consumer,
    payload: EachMessagePayload,
  ): Promise<void> {
    await this.processWithRetry(payload);
    const { topic, partition, message } = payload;
    await consumer.commitOffsets([
      { topic, partition, offset: nextOffsetOf(message).toString() },
    ]);
  }

  private async processWithRetry(payload: EachMessagePayload): Promise<void> {
    const { topic, partition, message } = payload;
    for (let attempt = 0; ; attempt += 1) {
      try {
        await this.processor.process(toRawMessage(payload));
        return;
      } catch (error) {
        const canRetry =
          error instanceof TransientProcessingError &&
          !this.shutdownStarted.signal.aborted;
        if (!canRetry) throw error;
        const delayMs = backoffDelayMs(attempt);
        this.logger.warn(
          { topic, partition, offset: message.offset, delayMs },
          'treasury message retry scheduled',
        );
        await waitWithHeartbeats(
          delayMs,
          () => payload.heartbeat(),
          this.shutdownStarted.signal,
        );
      }
    }
  }
}

function toRawMessage({
  topic,
  partition,
  message,
}: EachMessagePayload): RawMessage {
  return {
    topic,
    partition,
    offset: message.offset,
    key: message.key,
    value: message.value,
  };
}

function backoffDelayMs(attempt: number): number {
  return Math.min(
    MAX_BACKOFF_MS,
    BASE_BACKOFF_MS * 2 ** Math.min(attempt, MAX_BACKOFF_EXPONENT),
  );
}

export async function waitWithHeartbeats(
  totalMs: number,
  heartbeat: () => Promise<void>,
  signal: AbortSignal,
  heartbeatIntervalMs = HEARTBEAT_INTERVAL_MS,
): Promise<void> {
  const endsAt = Date.now() + totalMs;
  while (!signal.aborted) {
    const leftMs = endsAt - Date.now();
    if (leftMs <= 0) return;
    await delay(Math.min(leftMs, heartbeatIntervalMs), { signal });
    if (signal.aborted) return;
    await heartbeat();
  }
}
