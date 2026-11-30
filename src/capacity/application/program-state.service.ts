import { Injectable, Logger } from '@nestjs/common';
import type { Money } from '../../common/money/money.js';
import type { MoneyInput } from '../../common/validation/schemas.js';
import type { Transaction } from '../../database/database.tokens.js';
import { CapacityErrors } from '../domain/capacity.errors.js';
import type { Program } from '../domain/models.js';
import type { ProgramStatus } from '../domain/models.js';
import { CapacityRepository } from '../infrastructure/capacity.repository.js';
import { CapacityEvents } from './capacity-events.js';
import { CurrencyPolicy } from './currency.policy.js';

export interface ProgramStateCommand {
  programId: string;
  version: bigint;
  limit: MoneyInput;
  status: ProgramStatus;
  messageId: string;
}

export interface ProgramUpdate {
  program: Program;
  newLimit: Money;
}

@Injectable()
export class ProgramStateService {
  private readonly logger = new Logger(ProgramStateService.name);

  constructor(
    private readonly repo: CapacityRepository,
    private readonly currencies: CurrencyPolicy,
  ) {}

  async upsert(tx: Transaction, command: ProgramStateCommand): Promise<void> {
    const update = await this.lockOrCreateIfNewer(tx, command);
    if (update !== undefined) await this.applyState(tx, update, command);
  }

  async lockOrCreateIfNewer(
    tx: Transaction,
    command: ProgramStateCommand,
  ): Promise<ProgramUpdate | undefined> {
    const newLimit = this.currencies.parseMoney(command.limit);
    const program = await this.lockOrCreate(tx, command, newLimit);
    assertSameCurrency(program, newLimit);
    if (command.version > program.treasuryVersion) {
      return { program, newLimit };
    }
    this.logger.log(
      {
        programId: program.id,
        messageId: command.messageId,
        version: command.version.toString(),
        currentVersion: program.treasuryVersion.toString(),
      },
      'stale program state ignored',
    );
    return undefined;
  }

  async applyState(
    tx: Transaction,
    { program, newLimit }: ProgramUpdate,
    command: ProgramStateCommand,
    lastReconciledAsOf?: Date,
  ): Promise<Program> {
    const updated = await this.repo.updateProgramState(tx, program.id, {
      limitMinor: newLimit.amountMinor,
      status: command.status,
      treasuryVersion: command.version,
      ...(lastReconciledAsOf === undefined ? {} : { lastReconciledAsOf }),
    });
    const limitChanged = newLimit.amountMinor !== program.limitMinor;
    const statusChanged = command.status !== program.status;
    if (limitChanged) {
      await this.repo.insertMovement(tx, {
        programId: program.id,
        type: 'LIMIT_CHANGE',
        deltaLimitMinor: newLimit.amountMinor - program.limitMinor,
        source: 'KAFKA',
        ref: command.messageId,
      });
    }
    if (limitChanged || statusChanged) {
      await this.repo.insertEvent(
        tx,
        CapacityEvents.programUpdated(updated, program.limitMinor),
        command.messageId,
      );
    }
    return updated;
  }

  private async lockOrCreate(
    tx: Transaction,
    command: ProgramStateCommand,
    newLimit: Money,
  ): Promise<Program> {
    const existing = await this.repo.lockProgram(tx, command.programId);
    if (existing !== undefined) return existing;
    await this.repo.insertProgramIfMissing(tx, {
      id: command.programId,
      currency: newLimit.code,
      limitMinor: 0n,
      status: command.status,
    });
    return this.repo.getLockedProgram(tx, command.programId);
  }
}

function assertSameCurrency(program: Program, newLimit: Money): void {
  if (program.currency !== newLimit.code) {
    throw CapacityErrors.programCurrencyChange(
      program.id,
      program.currency,
      newLimit.code,
    );
  }
}
