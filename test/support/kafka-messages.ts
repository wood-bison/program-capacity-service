import type { RawMessage } from '../../src/messaging/inbound/raw-message.js';
import { uniqueId } from './db.js';
import { TEST_TOPICS } from './kafka-container.js';

let offset = 0;

export function buildKafkaRecord(
  message: Record<string, unknown> | string,
): RawMessage {
  offset += 1;
  const programId = typeof message === 'string' ? '' : message.programId;
  return {
    topic: TEST_TOPICS.treasury.topic,
    partition: 0,
    offset: String(offset),
    key: Buffer.from(typeof programId === 'string' ? programId : ''),
    value: Buffer.from(
      typeof message === 'string' ? message : JSON.stringify(message),
    ),
  };
}

export function buildTreasuryMessage(
  type: string,
  programId: string,
  payload: Record<string, unknown>,
  envelopeOverrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    messageId: uniqueId('msg'),
    type,
    programId,
    occurredAt: new Date().toISOString(),
    payload,
    ...envelopeOverrides,
  };
}
