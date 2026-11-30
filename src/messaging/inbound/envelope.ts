import { z } from 'zod';
import { DomainError } from '../../common/errors/domain-error.js';
import {
  identifierSchema,
  programIdSchema,
} from '../../common/validation/schemas.js';

const MAX_MESSAGE_ID_LENGTH = 128;

export const inboundTypes = [
  'PROGRAM_UPSERTED',
  'PROGRAM_RECONCILIATION',
  'INVOICE_REPAID',
] as const;
export type InboundType = (typeof inboundTypes)[number];

export const envelopeSchema = z.strictObject({
  messageId: identifierSchema(MAX_MESSAGE_ID_LENGTH),
  type: z.enum(inboundTypes),
  programId: programIdSchema,
  version: z.number().int().positive().optional(),
  occurredAt: z.iso.datetime({ offset: true }),
  payload: z.record(z.string(), z.unknown()),
});
export type Envelope = z.infer<typeof envelopeSchema>;

export function requireVersion(envelope: Envelope): bigint {
  if (envelope.version === undefined) {
    throw TreasuryMessageErrors.versionRequired(envelope.type);
  }
  return BigInt(envelope.version);
}

export const TreasuryMessageErrors = {
  versionRequired: (type: string) =>
    new DomainError(
      'VERSION_REQUIRED',
      'validation',
      `${type} must carry a version`,
    ),
};
