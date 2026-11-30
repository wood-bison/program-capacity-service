import { MS_PER_SECOND } from '../../common/time.js';
import type { Reservation, ReservationStatus } from './models.js';
import { remainingProgramOf } from './release-math.js';

export interface SnapshotReservation {
  invoiceId: string;
  status: ReservationStatus;
  remainingMinor: bigint;
}

export type DiscrepancyReason =
  'missing-locally' | 'missing-in-snapshot' | 'released-locally';

export type ReconciliationAction =
  | {
      kind: 'adjust';
      reservation: Reservation;
      invoiceId: string;
      deltaMinor: bigint;
    }
  | {
      kind: 'release';
      reservation: Reservation;
      invoiceId: string;
      remainingMinor: bigint;
    }
  | { kind: 'keep-local'; invoiceId: string; reason: 'changed-after-snapshot' }
  | { kind: 'discrepancy'; invoiceId: string; reason: DiscrepancyReason };

export function planReconciliation(
  local: readonly Reservation[],
  snapshot: readonly SnapshotReservation[],
  asOf: Date,
  graceSeconds: number,
): ReconciliationAction[] {
  const lastTrustedChangeMs = asOf.getTime() - graceSeconds * MS_PER_SECOND;
  const snapshotByInvoiceId = new Map(
    snapshot.map((item) => [item.invoiceId, item]),
  );
  const localInvoiceIds = new Set(local.map((item) => item.invoiceId));
  return [
    ...local.flatMap(
      (reservation) =>
        actionFor(
          reservation,
          snapshotByInvoiceId.get(reservation.invoiceId),
          lastTrustedChangeMs,
        ) ?? [],
    ),
    ...snapshot
      .filter(
        (item) =>
          !localInvoiceIds.has(item.invoiceId) && item.status !== 'RELEASED',
      )
      .map((item) => discrepancy(item.invoiceId, 'missing-locally')),
  ];
}

function actionFor(
  reservation: Reservation,
  reported: SnapshotReservation | undefined,
  lastTrustedChangeMs: number,
): ReconciliationAction | undefined {
  const { invoiceId } = reservation;
  if (reported === undefined && reservation.status === 'RELEASED') {
    return undefined;
  }
  if (reservation.lastLocalChangeAt.getTime() > lastTrustedChangeMs) {
    return { kind: 'keep-local', invoiceId, reason: 'changed-after-snapshot' };
  }
  if (reported === undefined) {
    return discrepancy(invoiceId, 'missing-in-snapshot');
  }
  if (reservation.status === 'RELEASED') {
    return reported.status === 'RELEASED'
      ? undefined
      : discrepancy(invoiceId, 'released-locally');
  }
  if (reported.status === 'RELEASED') {
    return {
      kind: 'release',
      reservation,
      invoiceId,
      remainingMinor: remainingProgramOf(reservation),
    };
  }
  const deltaMinor = reported.remainingMinor - remainingProgramOf(reservation);
  return deltaMinor === 0n
    ? undefined
    : { kind: 'adjust', reservation, invoiceId, deltaMinor };
}

function discrepancy(
  invoiceId: string,
  reason: DiscrepancyReason,
): ReconciliationAction {
  return { kind: 'discrepancy', invoiceId, reason };
}
