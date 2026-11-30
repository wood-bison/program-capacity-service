import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import {
  ReleaseService,
  type ReleaseCommand,
} from '../../../capacity/application/release.service.js';
import { DomainError } from '../../../common/errors/domain-error.js';
import {
  invoiceIdSchema,
  optionalMoneyFields,
  releaseIdSchema,
  withRequestedMoney,
} from '../../../common/validation/schemas.js';
import type { Transaction } from '../../../database/database.tokens.js';
import type { Envelope } from '../envelope.js';
import type { InboundHandler } from '../inbound-handler.js';

const payloadSchema = withRequestedMoney(
  z.strictObject({
    invoiceId: invoiceIdSchema,
    releaseId: releaseIdSchema,
    ...optionalMoneyFields,
  }),
);
type Payload = z.output<typeof payloadSchema>;

@Injectable()
export class InvoiceRepaidHandler implements InboundHandler<Payload> {
  readonly type = 'INVOICE_REPAID' as const;
  readonly payloadSchema = payloadSchema;
  private readonly logger = new Logger(InvoiceRepaidHandler.name);

  constructor(private readonly releases: ReleaseService) {}

  async handle(
    tx: Transaction,
    envelope: Envelope,
    payload: Payload,
  ): Promise<void> {
    const command: ReleaseCommand = {
      programId: envelope.programId,
      ...payload,
      source: 'KAFKA',
      correlationId: envelope.messageId,
    };
    try {
      await this.releases.releaseInTransaction(tx, command);
    } catch (error) {
      if (!isAlreadyReleased(error)) throw error;
      this.logger.log(
        { programId: envelope.programId, invoiceId: payload.invoiceId },
        'already released reservation ignored',
      );
    }
  }
}

function isAlreadyReleased(error: unknown): boolean {
  return (
    error instanceof DomainError &&
    error.code === 'RESERVATION_ALREADY_RELEASED'
  );
}
