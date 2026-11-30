import type { CurrencyCode } from '../../common/money/currency.js';

export const programStatuses = ['ACTIVE', 'FROZEN', 'CLOSED'] as const;
export type ProgramStatus = (typeof programStatuses)[number];

export const reservationStatuses = [
  'RESERVED',
  'PARTIALLY_RELEASED',
  'RELEASED',
] as const;
export type ReservationStatus = (typeof reservationStatuses)[number];

export const closeReasons = ['REPAID', 'RECONCILED'] as const;
export type CloseReason = (typeof closeReasons)[number];

export const changeSources = ['API', 'KAFKA', 'SEED'] as const;
export type ChangeSource = (typeof changeSources)[number];

export interface Program {
  id: string;
  currency: CurrencyCode;
  limitMinor: bigint;
  reservedMinor: bigint;
  status: ProgramStatus;
  treasuryVersion: bigint;
  lastReconciledAsOf: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface Reservation {
  id: string;
  programId: string;
  invoiceId: string;
  status: ReservationStatus;
  invoiceAmountMinor: bigint;
  invoiceCurrency: CurrencyCode;
  fxBase: CurrencyCode | null;
  fxQuote: CurrencyCode | null;
  fxRate: string | null;
  fxRateAsOf: Date | null;
  programAmountMinor: bigint;
  adjustmentMinor: bigint;
  releasedInvoiceMinor: bigint;
  releasedProgramMinor: bigint;
  closeReason: CloseReason | null;
  lastLocalChangeAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface Release {
  id: string;
  reservationId: string;
  releaseId: string;
  invoiceAmountMinor: bigint;
  programAmountMinor: bigint;
  requestedFull: boolean;
  source: ChangeSource;
  createdAt: Date;
}

export type NewReservation = Pick<
  Reservation,
  | 'programId'
  | 'invoiceId'
  | 'status'
  | 'invoiceAmountMinor'
  | 'invoiceCurrency'
  | 'fxBase'
  | 'fxQuote'
  | 'fxRate'
  | 'fxRateAsOf'
  | 'programAmountMinor'
>;

export type NewRelease = Pick<
  Release,
  | 'reservationId'
  | 'releaseId'
  | 'invoiceAmountMinor'
  | 'programAmountMinor'
  | 'requestedFull'
  | 'source'
>;

export function availableOf(program: {
  limitMinor: bigint;
  reservedMinor: bigint;
}): bigint {
  return program.limitMinor - program.reservedMinor;
}
