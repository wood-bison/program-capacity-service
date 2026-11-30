import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { ReconciliationService } from '../../../capacity/application/reconciliation.service.js';
import {
  amountSchema,
  invoiceIdSchema,
  moneySchema,
} from '../../../common/validation/schemas.js';
import type { Transaction } from '../../../database/database.tokens.js';
import { programStatuses } from '../../../capacity/domain/models.js';
import { reservationStatuses } from '../../../capacity/domain/models.js';
import { requireVersion, type Envelope } from '../envelope.js';
import type { InboundHandler } from '../inbound-handler.js';

const MAX_SNAPSHOT_RESERVATIONS = 15_000;

const payloadSchema = z.strictObject({
  asOf: z.iso.datetime({ offset: true }),
  limit: moneySchema,
  status: z.enum(programStatuses),
  reservations: z
    .array(
      z.strictObject({
        invoiceId: invoiceIdSchema,
        status: z.enum(reservationStatuses),
        remainingAmount: amountSchema,
      }),
    )
    .max(MAX_SNAPSHOT_RESERVATIONS)
    .refine(
      (items) => new Set(items.map((i) => i.invoiceId)).size === items.length,
      { message: 'invoiceId must be unique in a snapshot' },
    ),
});
type Payload = z.infer<typeof payloadSchema>;

@Injectable()
export class ProgramReconciliationHandler implements InboundHandler<Payload> {
  readonly type = 'PROGRAM_RECONCILIATION' as const;
  readonly payloadSchema = payloadSchema;

  constructor(private readonly reconciliation: ReconciliationService) {}

  handle(tx: Transaction, envelope: Envelope, payload: Payload): Promise<void> {
    return this.reconciliation.reconcile(tx, {
      ...payload,
      programId: envelope.programId,
      version: requireVersion(envelope),
      messageId: envelope.messageId,
    });
  }
}
