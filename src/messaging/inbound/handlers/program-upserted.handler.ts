import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { ProgramStateService } from '../../../capacity/application/program-state.service.js';
import { programStatuses } from '../../../capacity/domain/models.js';
import { moneySchema } from '../../../common/validation/schemas.js';
import type { Transaction } from '../../../database/database.tokens.js';
import { requireVersion, type Envelope } from '../envelope.js';
import type { InboundHandler } from '../inbound-handler.js';

const payloadSchema = z.strictObject({
  limit: moneySchema,
  status: z.enum(programStatuses),
});
type Payload = z.infer<typeof payloadSchema>;

@Injectable()
export class ProgramUpsertedHandler implements InboundHandler<Payload> {
  readonly type = 'PROGRAM_UPSERTED' as const;
  readonly payloadSchema = payloadSchema;

  constructor(private readonly programs: ProgramStateService) {}

  handle(tx: Transaction, envelope: Envelope, payload: Payload): Promise<void> {
    return this.programs.upsert(tx, {
      ...payload,
      programId: envelope.programId,
      version: requireVersion(envelope),
      messageId: envelope.messageId,
    });
  }
}
