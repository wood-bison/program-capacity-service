import { Kafka, logLevel } from 'kafkajs';

const LOCAL_BROKERS = '127.0.0.1:29092';

export const cliTopics = {
  treasury: process.env.KAFKA_TOPIC_TREASURY ?? 'treasury.capacity',
  dlq: process.env.KAFKA_TOPIC_DLQ ?? 'capacity.dlq',
};

export function createCliKafka(clientId: string): Kafka {
  return new Kafka({
    clientId,
    brokers: (process.env.KAFKA_BROKERS ?? LOCAL_BROKERS).split(','),
    logLevel: logLevel.ERROR,
  });
}
