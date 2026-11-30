import type {
  Consumer,
  EachMessagePayload,
  IHeaders,
  Kafka,
  KafkaMessage,
  Producer,
} from 'kafkajs';
import { INVALID_MESSAGE_REASONS } from '../inbound/treasury-message.validation.js';
import { nextOffsetOf } from './kafka.factory.js';
import { DLQ_HEADERS } from './dead-letter.publisher.js';
import { ACKS_ALL, BASE_PRODUCER_CONFIG } from './kafka.factory.js';

const DEFAULT_TIMEOUT_MS = 60_000;

const REASONS_THAT_FAIL_AGAIN: ReadonlySet<string> = new Set(
  Object.values(INVALID_MESSAGE_REASONS),
);

export interface ReplayOptions {
  dlqTopic: string;
  reason: string;
  groupId?: string;
  timeoutMs?: number;
}

export interface ReplayResult {
  replayed: number;
  skipped: number;
}

type EndOffsetByPartition = Map<number, bigint>;

const replayGroupIdFor = (reason: string): string =>
  `capacity-dlq-replay-${reason.toLowerCase()}`;

export async function replayDeadLetters(
  kafka: Kafka,
  options: ReplayOptions,
): Promise<ReplayResult> {
  assertReplayable(options.reason);
  const groupId = options.groupId ?? replayGroupIdFor(options.reason);
  const unread = await findUnreadPartitions(kafka, options.dlqTopic, groupId);
  if (unread.size === 0) return { replayed: 0, skipped: 0 };
  return new DeadLetterReplay(kafka, options, groupId, unread).run();
}

function assertReplayable(reason: string): void {
  if (REASONS_THAT_FAIL_AGAIN.has(reason)) {
    throw new Error(
      `${reason} letters fail the same way again; fix and resend them at the source`,
    );
  }
}

async function findUnreadPartitions(
  kafka: Kafka,
  dlqTopic: string,
  groupId: string,
): Promise<EndOffsetByPartition> {
  const admin = kafka.admin();
  await admin.connect();
  try {
    const topicOffsets = await admin.fetchTopicOffsets(dlqTopic);
    const [groupOffsets] = await admin.fetchOffsets({
      groupId,
      topics: [dlqTopic],
    });
    const committedByPartition = new Map(
      (groupOffsets?.partitions ?? []).map((item) => [
        item.partition,
        BigInt(item.offset),
      ]),
    );
    const unread: EndOffsetByPartition = new Map();
    for (const { partition, low, high } of topicOffsets) {
      const committed = committedByPartition.get(partition) ?? -1n;
      const readFrom = committed < BigInt(low) ? BigInt(low) : committed;
      if (BigInt(high) > readFrom) unread.set(partition, BigInt(high));
    }
    return unread;
  } finally {
    await admin.disconnect();
  }
}

class DeadLetterReplay {
  private readonly result: ReplayResult = { replayed: 0, skipped: 0 };
  private readonly producer: Producer;
  private readonly consumer: Consumer;

  constructor(
    kafka: Kafka,
    private readonly options: ReplayOptions,
    groupId: string,
    private readonly unread: EndOffsetByPartition,
  ) {
    this.producer = kafka.producer(BASE_PRODUCER_CONFIG);
    this.consumer = kafka.consumer({ groupId });
  }

  async run(): Promise<ReplayResult> {
    await this.producer.connect();
    await this.consumer.connect();
    try {
      await this.consumeUntilCaughtUp();
    } finally {
      await this.consumer.disconnect();
      await this.producer.disconnect();
    }
    return this.result;
  }

  private async consumeUntilCaughtUp(): Promise<void> {
    await this.consumer.subscribe({
      topics: [this.options.dlqTopic],
      fromBeginning: true,
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('DLQ replay timed out')),
        this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      );
      const finish = (error?: unknown): void => {
        clearTimeout(timer);
        if (error === undefined) resolve();
        else reject(error);
      };
      this.consumer.on(this.consumer.events.CRASH, (event) =>
        finish(event.payload.error),
      );
      this.consumer
        .run({
          autoCommit: false,
          eachMessage: async (payload) => {
            await this.replayLetter(payload);
            if (this.unread.size === 0) finish();
          },
        })
        .catch(finish);
    });
  }

  private async replayLetter({
    partition,
    message,
  }: EachMessagePayload): Promise<void> {
    const originalTopic = headerOf(message.headers, DLQ_HEADERS.originalTopic);
    const hasRequestedReason =
      headerOf(message.headers, DLQ_HEADERS.reason) === this.options.reason;
    if (originalTopic !== undefined && hasRequestedReason) {
      await this.resend(originalTopic, message);
      this.result.replayed += 1;
    } else {
      this.result.skipped += 1;
    }
    await this.commitPast(partition, message);
  }

  private async resend(topic: string, message: KafkaMessage): Promise<void> {
    await this.producer.send({
      topic,
      acks: ACKS_ALL,
      messages: [{ key: message.key, value: message.value }],
    });
  }

  private async commitPast(
    partition: number,
    message: KafkaMessage,
  ): Promise<void> {
    const nextOffset = nextOffsetOf(message);
    await this.consumer.commitOffsets([
      {
        topic: this.options.dlqTopic,
        partition,
        offset: nextOffset.toString(),
      },
    ]);
    const endOffset = this.unread.get(partition);
    if (endOffset !== undefined && nextOffset >= endOffset) {
      this.unread.delete(partition);
    }
  }
}

function headerOf(
  headers: IHeaders | undefined,
  name: string,
): string | undefined {
  const value = headers?.[name];
  const first = Array.isArray(value) ? value[0] : value;
  return first?.toString('utf8');
}
