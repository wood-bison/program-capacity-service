import { Injectable, Logger } from '@nestjs/common';
import { isTemporaryDatabaseError } from '../../common/errors/database.errors.js';
import { DomainError } from '../../common/errors/domain-error.js';
import { errorMessage } from '../../common/errors/error-message.js';
import { TransactionRunner } from '../../database/transaction-runner.js';
import { MetricsService } from '../../observability/metrics/metrics.service.js';
import { DeadLetterPublisher } from '../kafka/dead-letter.publisher.js';
import { InvoiceRepaidHandler } from './handlers/invoice-repaid.handler.js';
import { ProgramReconciliationHandler } from './handlers/program-reconciliation.handler.js';
import { ProgramUpsertedHandler } from './handlers/program-upserted.handler.js';
import { ProcessedMessageRepository } from './processed-message.repository.js';
import type { RawMessage } from './raw-message.js';
import {
  isRejection,
  validateTreasuryMessage,
  type HandlersByType,
  type Rejection,
  type ValidMessage,
} from './treasury-message.validation.js';

export type ProcessOutcome = 'processed' | 'duplicate' | 'dead-lettered';

export class TransientProcessingError extends Error {
  constructor(cause: unknown) {
    super('transient failure while processing a message', { cause });
    this.name = 'TransientProcessingError';
  }
}

@Injectable()
export class MessageProcessor {
  private readonly logger = new Logger(MessageProcessor.name);
  private readonly handlers: HandlersByType;

  constructor(
    private readonly transactions: TransactionRunner,
    private readonly processedMessages: ProcessedMessageRepository,
    private readonly deadLetters: DeadLetterPublisher,
    private readonly metrics: MetricsService,
    programUpserted: ProgramUpsertedHandler,
    invoiceRepaid: InvoiceRepaidHandler,
    programReconciliation: ProgramReconciliationHandler,
  ) {
    this.handlers = {
      PROGRAM_UPSERTED: programUpserted,
      INVOICE_REPAID: invoiceRepaid,
      PROGRAM_RECONCILIATION: programReconciliation,
    };
  }

  async process(message: RawMessage): Promise<ProcessOutcome> {
    const validated = validateTreasuryMessage(message, this.handlers);
    const type = isRejection(validated) ? 'unknown' : validated.envelope.type;
    try {
      const outcome = isRejection(validated)
        ? await this.deadLetter(message, validated)
        : await this.handle(message, validated);
      this.metrics.kafkaMessages.inc({ type, outcome });
      return outcome;
    } catch (error) {
      this.metrics.kafkaMessages.inc({ type, outcome: 'transient' });
      throw error;
    }
  }

  private async handle(
    message: RawMessage,
    validated: ValidMessage,
  ): Promise<ProcessOutcome> {
    try {
      return await this.handleFirstDelivery(message, validated);
    } catch (error) {
      if (isTemporaryDatabaseError(error)) {
        throw new TransientProcessingError(error);
      }
      if (!(error instanceof DomainError)) {
        this.logger.error(
          {
            err: error,
            messageId: validated.envelope.messageId,
            type: validated.envelope.type,
          },
          'treasury message failed unexpectedly',
        );
      }
      return this.deadLetter(message, toRejection(error));
    }
  }

  private async handleFirstDelivery(
    message: RawMessage,
    { envelope, handler, payload }: ValidMessage,
  ): Promise<ProcessOutcome> {
    const outcome = await this.transactions.run(async (tx) => {
      const isFirstDelivery = await this.processedMessages.claimFirstDelivery(
        tx,
        envelope.messageId,
        message.topic,
      );
      if (!isFirstDelivery) return 'duplicate';
      await handler.handle(tx, envelope, payload);
      return 'processed';
    });
    this.logger.log(
      { messageId: envelope.messageId, type: envelope.type, outcome },
      'treasury message handled',
    );
    return outcome;
  }

  private async deadLetter(
    message: RawMessage,
    { reason, detail }: Rejection,
  ): Promise<ProcessOutcome> {
    await this.deadLetters.publish({ message, reason, detail });
    return 'dead-lettered';
  }
}

function toRejection(error: unknown): Rejection {
  return error instanceof DomainError
    ? { reason: error.code, detail: error.message }
    : { reason: 'UNEXPECTED_ERROR', detail: errorMessage(error) };
}
