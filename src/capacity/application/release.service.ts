import { Injectable } from '@nestjs/common';
import { Money } from '../../common/money/money.js';
import type { MoneyInput } from '../../common/validation/schemas.js';
import type { Transaction } from '../../database/database.tokens.js';
import { TransactionRunner } from '../../database/transaction-runner.js';
import { CountOutcome } from '../../observability/metrics/count-outcome.decorator.js';
import { MetricsService } from '../../observability/metrics/metrics.service.js';
import { CapacityErrors } from '../domain/capacity.errors.js';
import type { ChangeSource } from '../domain/models.js';
import type { Program, Release, Reservation } from '../domain/models.js';
import { computeRelease, remainingInvoiceOf } from '../domain/release-math.js';
import { CapacityRepository } from '../infrastructure/capacity.repository.js';
import { CapacityEvents } from './capacity-events.js';
import { CurrencyPolicy } from './currency.policy.js';

export interface ReleaseCommand {
  programId: string;
  invoiceId: string;
  releaseId: string;
  requested?: MoneyInput;
  source: ChangeSource;
  correlationId?: string;
}

export interface ReleaseResult {
  created: boolean;
  release: Release;
  reservation: Reservation;
  program: Program;
}

@Injectable()
export class ReleaseService {
  constructor(
    private readonly transactions: TransactionRunner,
    private readonly repo: CapacityRepository,
    private readonly currencies: CurrencyPolicy,
    private readonly metrics: MetricsService,
  ) {}

  @CountOutcome<ReleaseService, [ReleaseCommand]>((self, outcome, command) =>
    self.metrics.countRelease(command.source, outcome),
  )
  async release(command: ReleaseCommand): Promise<ReleaseResult> {
    const requested = this.parseRequested(command);
    return this.transactions.run((tx) =>
      this.applyRelease(tx, command, requested),
    );
  }

  async releaseInTransaction(
    tx: Transaction,
    command: ReleaseCommand,
  ): Promise<ReleaseResult> {
    return this.applyRelease(tx, command, this.parseRequested(command));
  }

  private async applyRelease(
    tx: Transaction,
    command: ReleaseCommand,
    requested: Money | undefined,
  ): Promise<ReleaseResult> {
    const program = await this.repo.getLockedProgram(tx, command.programId);
    const reservation = await this.repo.getReservation(
      tx,
      command.programId,
      command.invoiceId,
    );
    const earlier = await this.repo.findRelease(
      tx,
      reservation.id,
      command.releaseId,
    );
    if (earlier !== undefined) {
      assertSameReleaseRequest(earlier, requested, reservation);
      return { created: false, release: earlier, reservation, program };
    }

    assertReleasable(reservation, requested);
    const releaseInvoiceMinor = releaseAmountFor(reservation, requested);
    const step = computeRelease(reservation, releaseInvoiceMinor);

    const updatedReservation = await this.repo.saveLocalChange(
      tx,
      reservation.id,
      {
        status: step.isFullyReleased ? 'RELEASED' : 'PARTIALLY_RELEASED',
        releasedInvoiceMinor: step.releasedInvoiceMinor,
        releasedProgramMinor: step.releasedProgramMinor,
        closeReason: step.isFullyReleased ? 'REPAID' : null,
      },
    );
    const updatedProgram = await this.repo.releaseReserved(
      tx,
      program.id,
      step.deltaProgramMinor,
    );
    const release = await this.repo.insertRelease(tx, {
      reservationId: reservation.id,
      releaseId: command.releaseId,
      invoiceAmountMinor: releaseInvoiceMinor,
      programAmountMinor: step.deltaProgramMinor,
      requestedFull: requested === undefined,
      source: command.source,
    });
    await this.repo.insertMovement(tx, {
      programId: program.id,
      reservationId: reservation.id,
      type: 'RELEASE',
      deltaReservedMinor: -step.deltaProgramMinor,
      source: command.source,
      ref: command.correlationId ?? command.releaseId,
    });
    await this.repo.insertEvent(
      tx,
      CapacityEvents.reservationReleased(
        updatedReservation,
        release,
        program.currency,
        'REPAYMENT',
      ),
      command.correlationId,
    );
    return {
      created: true,
      release,
      reservation: updatedReservation,
      program: updatedProgram,
    };
  }

  private parseRequested(command: ReleaseCommand): Money | undefined {
    return command.requested === undefined
      ? undefined
      : this.currencies.parsePositiveMoney(command.requested);
  }
}

function assertReleasable(
  reservation: Reservation,
  requested: Money | undefined,
): void {
  if (reservation.status === 'RELEASED') {
    throw CapacityErrors.reservationAlreadyReleased(reservation.invoiceId);
  }
  if (
    requested !== undefined &&
    requested.code !== reservation.invoiceCurrency
  ) {
    throw CapacityErrors.currencyMismatch(
      reservation.invoiceCurrency,
      requested.code,
    );
  }
}

function releaseAmountFor(
  reservation: Reservation,
  requested: Money | undefined,
): bigint {
  const remainingMinor = remainingInvoiceOf(reservation);
  const releaseMinor = requested?.amountMinor ?? remainingMinor;
  if (releaseMinor > remainingMinor) {
    throw CapacityErrors.releaseExceedsReserved(
      Money.fromMinor(releaseMinor, reservation.invoiceCurrency),
      Money.fromMinor(remainingMinor, reservation.invoiceCurrency),
    );
  }
  return releaseMinor;
}

function assertSameReleaseRequest(
  existing: Release,
  requested: Money | undefined,
  reservation: Reservation,
): void {
  const isSameRequest =
    requested === undefined
      ? existing.requestedFull
      : !existing.requestedFull &&
        requested.code === reservation.invoiceCurrency &&
        requested.amountMinor === existing.invoiceAmountMinor;
  if (!isSameRequest) {
    throw CapacityErrors.idempotencyConflict('Release with this releaseId', {
      releaseId: existing.releaseId,
    });
  }
}
