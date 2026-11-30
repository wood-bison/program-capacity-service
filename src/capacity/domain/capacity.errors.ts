import { DomainError } from '../../common/errors/domain-error.js';
import type { Money } from '../../common/money/money.js';

export const CapacityErrors = {
  programNotFound: (programId: string) =>
    new DomainError(
      'PROGRAM_NOT_FOUND',
      'not_found',
      `Program ${programId} not found`,
      { programId },
    ),
  programNotActive: (programId: string, status: string) =>
    new DomainError(
      'PROGRAM_NOT_ACTIVE',
      'conflict',
      `Program ${programId} is ${status}: new reservations are not allowed`,
      {
        programId,
        status,
      },
    ),
  insufficientCapacity: (requested: Money, available: Money) =>
    new DomainError(
      'INSUFFICIENT_CAPACITY',
      'conflict',
      'Not enough capacity for this reservation',
      {
        requested: requested.toJSON(),
        available: available.toJSON(),
      },
    ),
  reservationNotFound: (programId: string, invoiceId: string) =>
    new DomainError(
      'RESERVATION_NOT_FOUND',
      'not_found',
      `No reservation for invoice ${invoiceId}`,
      {
        programId,
        invoiceId,
      },
    ),
  reservationAlreadyReleased: (invoiceId: string) =>
    new DomainError(
      'RESERVATION_ALREADY_RELEASED',
      'conflict',
      `Reservation for invoice ${invoiceId} is already fully released`,
      {
        invoiceId,
      },
    ),
  idempotencyConflict: (subject: string, details: Record<string, unknown>) =>
    new DomainError(
      'IDEMPOTENCY_CONFLICT',
      'conflict',
      `${subject} already exists with different data`,
      details,
    ),
  currencyMismatch: (expected: string, received: string) =>
    new DomainError(
      'CURRENCY_MISMATCH',
      'validation',
      `Amount must be in the invoice currency ${expected}`,
      {
        expected,
        received,
      },
    ),
  programCurrencyChange: (
    programId: string,
    current: string,
    received: string,
  ) =>
    new DomainError(
      'PROGRAM_CURRENCY_CHANGE',
      'validation',
      'The program currency cannot change',
      { programId, current, received },
    ),
  releaseExceedsReserved: (requested: Money, remaining: Money) =>
    new DomainError(
      'RELEASE_EXCEEDS_RESERVED',
      'conflict',
      'Release is larger than the amount still reserved',
      {
        requested: requested.toJSON(),
        remaining: remaining.toJSON(),
      },
    ),
};
