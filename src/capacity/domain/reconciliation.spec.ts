import { describe, expect, it } from 'vitest';
import type { Reservation, ReservationStatus } from './models.js';
import { planReconciliation } from './reconciliation.js';

const AS_OF = new Date('2026-11-26T12:00:00Z');
const HOUR_BEFORE_AS_OF = new Date('2026-11-26T11:00:00Z');
const AFTER_AS_OF = new Date('2026-11-26T12:00:30Z');
const GRACE_SECONDS = 60;

function buildLocalReservation(
  invoiceId: string,
  remainingMinor: bigint,
  changedAt = HOUR_BEFORE_AS_OF,
  status: ReservationStatus = 'RESERVED',
): Reservation {
  return {
    id: `id-${invoiceId}`,
    programId: 'prg-1',
    invoiceId,
    status,
    invoiceAmountMinor: remainingMinor,
    invoiceCurrency: 'USD',
    fxBase: null,
    fxQuote: null,
    fxRate: null,
    fxRateAsOf: null,
    programAmountMinor: remainingMinor,
    adjustmentMinor: 0n,
    releasedInvoiceMinor: 0n,
    releasedProgramMinor: 0n,
    closeReason: null,
    lastLocalChangeAt: changedAt,
    createdAt: changedAt,
    updatedAt: changedAt,
  };
}

describe('planReconciliation', () => {
  it('adjusts an amount that differs', () => {
    expect(
      planReconciliation(
        [buildLocalReservation('a', 10834n)],
        [{ invoiceId: 'a', status: 'RESERVED', remainingMinor: 10000n }],
        AS_OF,
        GRACE_SECONDS,
      ),
    ).toEqual([
      {
        kind: 'adjust',
        reservation: expect.objectContaining({ id: 'id-a' }),
        invoiceId: 'a',
        deltaMinor: -834n,
      },
    ]);
  });

  it('plans nothing when amounts match', () => {
    expect(
      planReconciliation(
        [buildLocalReservation('a', 500n)],
        [{ invoiceId: 'a', status: 'RESERVED', remainingMinor: 500n }],
        AS_OF,
        GRACE_SECONDS,
      ),
    ).toEqual([]);
  });

  it('releases a reservation the treasury reports as released', () => {
    expect(
      planReconciliation(
        [buildLocalReservation('a', 500n)],
        [{ invoiceId: 'a', status: 'RELEASED', remainingMinor: 0n }],
        AS_OF,
        GRACE_SECONDS,
      ),
    ).toEqual([
      {
        kind: 'release',
        reservation: expect.objectContaining({ id: 'id-a' }),
        invoiceId: 'a',
        remainingMinor: 500n,
      },
    ]);
  });

  it('keeps reservations changed locally after the snapshot or inside the grace window', () => {
    const insideGraceWindow = new Date(AS_OF.getTime() - 30_000);
    const actions = planReconciliation(
      [
        buildLocalReservation('a', 500n, AFTER_AS_OF),
        buildLocalReservation('b', 500n, insideGraceWindow),
      ],
      [
        { invoiceId: 'a', status: 'RELEASED', remainingMinor: 0n },
        { invoiceId: 'b', status: 'RESERVED', remainingMinor: 1n },
      ],
      AS_OF,
      GRACE_SECONDS,
    );
    expect(actions.map((action) => action.kind)).toEqual([
      'keep-local',
      'keep-local',
    ]);
  });

  it('never re-opens a reservation released locally', () => {
    expect(
      planReconciliation(
        [buildLocalReservation('a', 0n, HOUR_BEFORE_AS_OF, 'RELEASED')],
        [{ invoiceId: 'a', status: 'RESERVED', remainingMinor: 500n }],
        AS_OF,
        GRACE_SECONDS,
      ),
    ).toEqual([
      { kind: 'discrepancy', invoiceId: 'a', reason: 'released-locally' },
    ]);
  });

  it('keeps a reservation created after the snapshot instead of reporting it', () => {
    expect(
      planReconciliation(
        [buildLocalReservation('new', 500n, AFTER_AS_OF)],
        [],
        AS_OF,
        GRACE_SECONDS,
      ),
    ).toEqual([
      {
        kind: 'keep-local',
        invoiceId: 'new',
        reason: 'changed-after-snapshot',
      },
    ]);
  });

  it('reports reservations missing on either side without changing them', () => {
    expect(
      planReconciliation(
        [buildLocalReservation('ours', 500n)],
        [{ invoiceId: 'theirs', status: 'RESERVED', remainingMinor: 500n }],
        AS_OF,
        GRACE_SECONDS,
      ),
    ).toEqual([
      { kind: 'discrepancy', invoiceId: 'ours', reason: 'missing-in-snapshot' },
      { kind: 'discrepancy', invoiceId: 'theirs', reason: 'missing-locally' },
    ]);
  });
});
