import type { Kafka } from 'kafkajs';
import { describe, expect, it, vi } from 'vitest';
import { createTestEnv } from '../../../test/support/config.js';
import { MetricsService } from '../../observability/metrics/metrics.service.js';
import type { MessageProcessor } from '../inbound/message.processor.js';
import { TreasuryConsumer } from './treasury.consumer.js';

type Listener = (event: {
  payload: { restart: boolean; error: Error };
}) => void;

function createFakeKafka() {
  const crashListeners: Listener[] = [];
  const consumer = vi.fn(() => ({
    events: { HEARTBEAT: 'consumer.heartbeat', CRASH: 'consumer.crash' },
    on: (event: string, listener: Listener) => {
      if (event === 'consumer.crash') crashListeners.push(listener);
    },
    connect: async () => undefined,
    subscribe: async () => undefined,
    run: async () => undefined,
    disconnect: async () => undefined,
  }));
  const crashLatest = () =>
    crashListeners.at(-1)!({
      payload: { restart: false, error: new Error('broker gone') },
    });
  return { kafka: { consumer } as unknown as Kafka, consumer, crashLatest };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('TreasuryConsumer after a crash kafkajs does not recover from', () => {
  it('starts a new consumer, but not once shutdown has started', async () => {
    const { kafka, consumer, crashLatest } = createFakeKafka();
    const treasuryConsumer = new TreasuryConsumer(
      kafka,
      {} as MessageProcessor,
      createTestEnv({
        KAFKA_ENABLED: true,
        KAFKA_GROUP_ID: 'group',
        KAFKA_TOPIC_TREASURY: 'topic',
      }),
      new MetricsService(),
    );

    treasuryConsumer.onApplicationBootstrap();
    await flush();
    expect(consumer).toHaveBeenCalledTimes(1);

    crashLatest();
    await flush();
    expect(consumer).toHaveBeenCalledTimes(2);

    await treasuryConsumer.beforeApplicationShutdown();
    crashLatest();
    await flush();
    expect(consumer).toHaveBeenCalledTimes(2);
  });
});
