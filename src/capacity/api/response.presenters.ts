import type { CurrencyCode } from '../../common/money/currency.js';
import { Money, type MoneyJson } from '../../common/money/money.js';
import type { ReservationDetail } from '../application/capacity-query.service.js';
import type { ReleaseResult } from '../application/release.service.js';
import type { ReserveResult } from '../application/reserve.service.js';
import type { Program, Release, Reservation } from '../domain/models.js';
import { availableOf } from '../domain/models.js';
import { remainingProgramOf } from '../domain/release-math.js';

export interface AvailabilityView {
  programId: string;
  currency: string;
  status: string;
  limit: string;
  reserved: string;
  available: string;
  overLimit: boolean;
  updatedAt: string;
}

export interface ReleaseView {
  releaseId: string;
  invoiceAmount: MoneyJson;
  programAmount: MoneyJson;
  source: string;
  createdAt: string;
}

export interface FxView {
  base: string;
  quote: string;
  rate: string;
  asOf: string;
}

export interface ReservationView {
  programId: string;
  invoiceId: string;
  status: string;
  invoiceAmount: MoneyJson;
  programAmount: MoneyJson;
  fx: FxView | null;
  adjustment: MoneyJson;
  released: { invoiceAmount: MoneyJson; programAmount: MoneyJson };
  remaining: MoneyJson;
  closeReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReservationDetailView extends ReservationView {
  releases: ReleaseView[];
}

export interface ReserveResponse extends ReservationView {
  availability: AvailabilityView;
}

export interface ReleaseResponse extends ReleaseView {
  reservation: ReservationView;
  availability: AvailabilityView;
}

export function presentReserveResult(result: ReserveResult): ReserveResponse {
  return {
    ...presentReservation(result.reservation, result.program.currency),
    availability: presentAvailability(result.program),
  };
}

export function presentReleaseResult(result: ReleaseResult): ReleaseResponse {
  return {
    ...presentRelease(
      result.release,
      result.reservation,
      result.program.currency,
    ),
    reservation: presentReservation(
      result.reservation,
      result.program.currency,
    ),
    availability: presentAvailability(result.program),
  };
}

export function presentReservationDetail({
  program,
  reservation,
  releases,
}: ReservationDetail): ReservationDetailView {
  return {
    ...presentReservation(reservation, program.currency),
    releases: releases.map((release) =>
      presentRelease(release, reservation, program.currency),
    ),
  };
}

export function presentAvailability(program: Program): AvailabilityView {
  const available = availableOf(program);
  return {
    programId: program.id,
    currency: program.currency,
    status: program.status,
    limit: Money.fromMinor(program.limitMinor, program.currency).toString(),
    reserved: Money.fromMinor(
      program.reservedMinor,
      program.currency,
    ).toString(),
    available: Money.fromMinor(available, program.currency).toString(),
    overLimit: available < 0n,
    updatedAt: program.updatedAt.toISOString(),
  };
}

function presentReservation(
  reservation: Reservation,
  programCurrency: CurrencyCode,
): ReservationView {
  const { invoiceCurrency } = reservation;
  return {
    programId: reservation.programId,
    invoiceId: reservation.invoiceId,
    status: reservation.status,
    invoiceAmount: Money.json(reservation.invoiceAmountMinor, invoiceCurrency),
    programAmount: Money.json(reservation.programAmountMinor, programCurrency),
    fx: presentFx(reservation),
    adjustment: Money.json(reservation.adjustmentMinor, programCurrency),
    released: {
      invoiceAmount: Money.json(
        reservation.releasedInvoiceMinor,
        invoiceCurrency,
      ),
      programAmount: Money.json(
        reservation.releasedProgramMinor,
        programCurrency,
      ),
    },
    remaining: Money.json(remainingProgramOf(reservation), programCurrency),
    closeReason: reservation.closeReason,
    createdAt: reservation.createdAt.toISOString(),
    updatedAt: reservation.updatedAt.toISOString(),
  };
}

function presentFx({
  fxBase,
  fxQuote,
  fxRate,
  fxRateAsOf,
}: Reservation): FxView | null {
  if (
    fxBase === null ||
    fxQuote === null ||
    fxRate === null ||
    fxRateAsOf === null
  ) {
    return null;
  }
  return {
    base: fxBase,
    quote: fxQuote,
    rate: fxRate,
    asOf: fxRateAsOf.toISOString(),
  };
}

function presentRelease(
  release: Release,
  reservation: Reservation,
  programCurrency: CurrencyCode,
): ReleaseView {
  return {
    releaseId: release.releaseId,
    invoiceAmount: Money.json(
      release.invoiceAmountMinor,
      reservation.invoiceCurrency,
    ),
    programAmount: Money.json(release.programAmountMinor, programCurrency),
    source: release.source,
    createdAt: release.createdAt.toISOString(),
  };
}
