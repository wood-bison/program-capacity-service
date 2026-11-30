import { Injectable } from '@nestjs/common';
import { currencyOf } from '../../common/money/currency.js';
import { Money } from '../../common/money/money.js';
import type { Transaction } from '../../database/database.tokens.js';
import { TransactionRunner } from '../../database/transaction-runner.js';
import type { Conversion } from '../../fx/conversion.js';
import { formatRate } from '../../fx/fx-rate.js';
import { FxService } from '../../fx/fx.service.js';
import { CountOutcome } from '../../observability/metrics/count-outcome.decorator.js';
import { MetricsService } from '../../observability/metrics/metrics.service.js';
import { CapacityErrors } from '../domain/capacity.errors.js';
import type { ChangeSource } from '../domain/models.js';
import type { NewReservation, Program, Reservation } from '../domain/models.js';
import { availableOf } from '../domain/models.js';
import { CapacityRepository } from '../infrastructure/capacity.repository.js';
import { CapacityEvents } from './capacity-events.js';
import { CurrencyPolicy } from './currency.policy.js';

export interface ReserveCommand {
  programId: string;
  invoiceId: string;
  amount: string;
  currency: string;
  source: ChangeSource;
  correlationId?: string;
}

export interface ReserveResult {
  created: boolean;
  reservation: Reservation;
  program: Program;
}

@Injectable()
export class ReserveService {
  constructor(
    private readonly transactions: TransactionRunner,
    private readonly repo: CapacityRepository,
    private readonly fx: FxService,
    private readonly currencies: CurrencyPolicy,
    private readonly metrics: MetricsService,
  ) {}

  @CountOutcome<ReserveService, [ReserveCommand]>((self, outcome) =>
    self.metrics.countReservation(outcome),
  )
  async reserve(command: ReserveCommand): Promise<ReserveResult> {
    const requested = this.currencies.parsePositiveMoney(command);
    return this.transactions.run((tx) =>
      this.reserveInTransaction(tx, command, requested),
    );
  }

  private async reserveInTransaction(
    tx: Transaction,
    command: ReserveCommand,
    requested: Money,
  ): Promise<ReserveResult> {
    const program = await this.repo.getLockedProgram(tx, command.programId);
    const existing = await this.repo.findReservation(
      tx,
      program.id,
      command.invoiceId,
    );
    if (existing !== undefined) {
      return replayReservation(existing, program, requested);
    }

    assertAcceptsReservations(program);
    const conversion = await this.fx.convertForReservation(
      tx,
      requested,
      currencyOf(program.currency),
    );
    const updatedProgram = await this.reserveCapacity(
      tx,
      program,
      conversion.result,
    );
    const reservation = await this.repo.insertReservation(
      tx,
      newReservation(program.id, command.invoiceId, requested, conversion),
    );
    await this.repo.insertMovement(tx, {
      programId: program.id,
      reservationId: reservation.id,
      type: 'RESERVE',
      deltaReservedMinor: reservation.programAmountMinor,
      source: command.source,
      ref: command.correlationId,
    });
    await this.repo.insertEvent(
      tx,
      CapacityEvents.reservationCreated(reservation, program.currency),
      command.correlationId,
    );
    return { created: true, reservation, program: updatedProgram };
  }

  private async reserveCapacity(
    tx: Transaction,
    program: Program,
    amount: Money,
  ): Promise<Program> {
    const updated = await this.repo.reserveWithinLimit(
      tx,
      program.id,
      amount.amountMinor,
    );
    if (updated === undefined) {
      throw CapacityErrors.insufficientCapacity(
        amount,
        Money.fromMinor(availableOf(program), program.currency),
      );
    }
    return updated;
  }
}

function assertAcceptsReservations(program: Program): void {
  if (program.status !== 'ACTIVE') {
    throw CapacityErrors.programNotActive(program.id, program.status);
  }
}

function replayReservation(
  existing: Reservation,
  program: Program,
  requested: Money,
): ReserveResult {
  const isSameRequest =
    existing.invoiceCurrency === requested.code &&
    existing.invoiceAmountMinor === requested.amountMinor;
  if (!isSameRequest) {
    throw CapacityErrors.idempotencyConflict('Reservation for this invoice', {
      invoiceId: existing.invoiceId,
      existing: Money.fromMinor(
        existing.invoiceAmountMinor,
        existing.invoiceCurrency,
      ).toJSON(),
      requested: requested.toJSON(),
    });
  }
  return { created: false, reservation: existing, program };
}

function newReservation(
  programId: string,
  invoiceId: string,
  requested: Money,
  conversion: Conversion,
): NewReservation {
  const { rate } = conversion;
  return {
    programId,
    invoiceId,
    status: 'RESERVED',
    invoiceAmountMinor: requested.amountMinor,
    invoiceCurrency: requested.code,
    fxBase: rate?.base ?? null,
    fxQuote: rate?.quote ?? null,
    fxRate: rate ? formatRate(rate.rateScaled) : null,
    fxRateAsOf: rate?.asOf ?? null,
    programAmountMinor: conversion.result.amountMinor,
  };
}
