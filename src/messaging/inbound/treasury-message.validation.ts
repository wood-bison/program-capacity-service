import { envelopeSchema, type Envelope, type InboundType } from './envelope.js';
import type { InboundHandler } from './inbound-handler.js';
import { readJsonValue, type RawMessage } from './raw-message.js';

export const INVALID_MESSAGE_REASONS = {
  json: 'INVALID_JSON',
  envelope: 'INVALID_ENVELOPE',
  key: 'KEY_MISMATCH',
  payload: 'INVALID_PAYLOAD',
} as const;

export interface Rejection {
  reason: string;
  detail: string;
}

export interface ValidMessage {
  envelope: Envelope;
  handler: InboundHandler;
  payload: unknown;
}

export type HandlersByType = Record<InboundType, InboundHandler>;

export function validateTreasuryMessage(
  message: RawMessage,
  handlers: HandlersByType,
): ValidMessage | Rejection {
  let json: unknown;
  try {
    json = readJsonValue(message);
  } catch {
    return reject('json', 'message value is not valid JSON');
  }

  const envelope = envelopeSchema.safeParse(json);
  if (!envelope.success) return reject('envelope', envelope.error.message);
  const { programId, type, payload } = envelope.data;

  const key = message.key?.toString('utf8') ?? '';
  if (key !== programId) {
    return reject(
      'key',
      `message key "${key}" must equal programId "${programId}" to keep per-program order`,
    );
  }

  const handler = handlers[type];
  const parsedPayload = handler.payloadSchema.safeParse(payload);
  if (!parsedPayload.success) {
    return reject('payload', parsedPayload.error.message);
  }
  return { envelope: envelope.data, handler, payload: parsedPayload.data };
}

export function isRejection(
  result: ValidMessage | Rejection,
): result is Rejection {
  return 'reason' in result;
}

function reject(
  reason: keyof typeof INVALID_MESSAGE_REASONS,
  detail: string,
): Rejection {
  return { reason: INVALID_MESSAGE_REASONS[reason], detail };
}
