import type { z } from 'zod';
import type { Transaction } from '../../database/database.tokens.js';
import type { Envelope, InboundType } from './envelope.js';

export interface InboundHandler<Payload = unknown> {
  readonly type: InboundType;
  readonly payloadSchema: z.ZodType<Payload, unknown>;
  handle(tx: Transaction, envelope: Envelope, payload: Payload): Promise<void>;
}
