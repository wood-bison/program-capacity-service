import type { CurrencyCode } from '../../common/money/currency.js';
import { Money, type MoneyJson } from '../../common/money/money.js';
import type { Program, Release, Reservation } from '../domain/models.js';
import type { ProgramStatus } from '../domain/models.js';
import { remainingProgramOf } from '../domain/release-math.js';

export type ReleaseReason = 'REPAYMENT' | 'RECONCILIATION';

export type CapacityEvent =
  | {
      type: 'RESERVATION_CREATED';
      programId: string;
      invoiceId: string;
      invoiceAmount: MoneyJson;
      programAmount: MoneyJson;
      fxRate: string | null;
      occurredAt: string;
    }
  | {
      type: 'RESERVATION_RELEASED';
      programId: string;
      invoiceId: string;
      releaseId: string;
      reason: ReleaseReason;
      invoiceAmount: MoneyJson;
      programAmount: MoneyJson;
      fullyReleased: boolean;
      occurredAt: string;
    }
  | {
      type: 'RESERVATION_ADJUSTED';
      programId: string;
      invoiceId: string;
      adjustment: MoneyJson;
      remaining: MoneyJson;
      occurredAt: string;
    }
  | {
      type: 'PROGRAM_UPDATED';
      programId: string;
      version: string;
      status: ProgramStatus;
      limit: MoneyJson;
      previousLimit: MoneyJson;
      occurredAt: string;
    };

export const CapacityEvents = {
  reservationCreated: (
    reservation: Reservation,
    programCurrency: CurrencyCode,
  ): CapacityEvent => ({
    type: 'RESERVATION_CREATED',
    programId: reservation.programId,
    invoiceId: reservation.invoiceId,
    invoiceAmount: Money.json(
      reservation.invoiceAmountMinor,
      reservation.invoiceCurrency,
    ),
    programAmount: Money.json(reservation.programAmountMinor, programCurrency),
    fxRate: reservation.fxRate,
    occurredAt: reservation.createdAt.toISOString(),
  }),

  reservationReleased: (
    reservation: Reservation,
    release: Release,
    programCurrency: CurrencyCode,
    reason: ReleaseReason,
  ): CapacityEvent => ({
    type: 'RESERVATION_RELEASED',
    programId: reservation.programId,
    invoiceId: reservation.invoiceId,
    releaseId: release.releaseId,
    reason,
    invoiceAmount: Money.json(
      release.invoiceAmountMinor,
      reservation.invoiceCurrency,
    ),
    programAmount: Money.json(release.programAmountMinor, programCurrency),
    fullyReleased: reservation.status === 'RELEASED',
    occurredAt: release.createdAt.toISOString(),
  }),

  reservationAdjusted: (
    reservation: Reservation,
    deltaMinor: bigint,
    programCurrency: CurrencyCode,
  ): CapacityEvent => ({
    type: 'RESERVATION_ADJUSTED',
    programId: reservation.programId,
    invoiceId: reservation.invoiceId,
    adjustment: Money.json(deltaMinor, programCurrency),
    remaining: Money.json(remainingProgramOf(reservation), programCurrency),
    occurredAt: reservation.updatedAt.toISOString(),
  }),

  programUpdated: (
    program: Program,
    previousLimitMinor: bigint,
  ): CapacityEvent => ({
    type: 'PROGRAM_UPDATED',
    programId: program.id,
    version: program.treasuryVersion.toString(),
    status: program.status,
    limit: Money.json(program.limitMinor, program.currency),
    previousLimit: Money.json(previousLimitMinor, program.currency),
    occurredAt: program.updatedAt.toISOString(),
  }),
};
