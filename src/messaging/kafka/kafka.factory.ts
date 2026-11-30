import { Logger } from '@nestjs/common';
import {
  Kafka,
  logLevel,
  Partitioners,
  type LogEntry,
  type ProducerConfig,
} from 'kafkajs';
import type { Env } from '../../config/env.schema.js';

export const KAFKA = Symbol('KAFKA');
export const ACKS_ALL = -1;

export const BASE_PRODUCER_CONFIG = {
  allowAutoTopicCreation: false,
  createPartitioner: Partitioners.DefaultPartitioner,
} as const satisfies ProducerConfig;

export function nextOffsetOf(message: { offset: string }): bigint {
  return BigInt(message.offset) + 1n;
}

const CLIENT_RETRIES = 8;
const CLIENT_INITIAL_RETRY_MS = 300;
const RECOVERABLE_CONNECTION_ERROR =
  /Connection error|Failed to connect to seed broker|Connection timeout|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|group coordinator is not available/;

export function createKafka(env: Env): Kafka {
  return new Kafka({
    clientId: env.KAFKA_CLIENT_ID,
    brokers: env.KAFKA_BROKERS,
    logLevel: logLevel.WARN,
    retry: {
      retries: CLIENT_RETRIES,
      initialRetryTime: CLIENT_INITIAL_RETRY_MS,
    },
    logCreator: () => logKafkaEntry(new Logger('kafkajs')),
  });
}

function logKafkaEntry(logger: Logger) {
  return ({ level, log }: LogEntry): void => {
    const { message, ...details } = log;
    const isRecoverable = isRecoverableConnectionError(
      `${message} ${String(details.error ?? '')}`,
    );
    if (level <= logLevel.ERROR && !isRecoverable) {
      logger.error(details, message);
    } else if (level <= logLevel.WARN) {
      logger.warn(details, message);
    } else {
      logger.debug(details, message);
    }
  };
}

function isRecoverableConnectionError(message: string): boolean {
  return RECOVERABLE_CONNECTION_ERROR.test(message);
}
