import {
  floorDiv,
  maxBigint,
  minBigint,
} from '../../common/money/bigint-math.js';

export interface ReleaseState {
  readonly invoiceAmountMinor: bigint;
  readonly programAmountMinor: bigint;
  readonly adjustmentMinor: bigint;
  readonly releasedInvoiceMinor: bigint;
  readonly releasedProgramMinor: bigint;
}

export interface ReleaseStep {
  readonly deltaProgramMinor: bigint;
  readonly releasedInvoiceMinor: bigint;
  readonly releasedProgramMinor: bigint;
  readonly isFullyReleased: boolean;
}

export function remainingProgramOf(state: ReleaseState): bigint {
  return (
    state.programAmountMinor +
    state.adjustmentMinor -
    state.releasedProgramMinor
  );
}

export function remainingInvoiceOf(
  state: Pick<ReleaseState, 'invoiceAmountMinor' | 'releasedInvoiceMinor'>,
): bigint {
  return state.invoiceAmountMinor - state.releasedInvoiceMinor;
}

export function computeRelease(
  state: ReleaseState,
  releaseInvoiceMinor: bigint,
): ReleaseStep {
  assertWithinInvoice(state, releaseInvoiceMinor);
  const releasedInvoiceMinor = state.releasedInvoiceMinor + releaseInvoiceMinor;
  const isFullyReleased = releasedInvoiceMinor === state.invoiceAmountMinor;
  const deltaProgramMinor = isFullyReleased
    ? remainingProgramOf(state)
    : proRataProgramDelta(state, releasedInvoiceMinor);
  return {
    deltaProgramMinor,
    releasedInvoiceMinor,
    releasedProgramMinor: state.releasedProgramMinor + deltaProgramMinor,
    isFullyReleased,
  };
}

function assertWithinInvoice(
  state: ReleaseState,
  releaseInvoiceMinor: bigint,
): void {
  if (releaseInvoiceMinor <= 0n) {
    throw new RangeError('Release amount must be positive');
  }
  if (releaseInvoiceMinor > remainingInvoiceOf(state)) {
    throw new RangeError('Release exceeds the remaining invoice amount');
  }
}

function proRataProgramDelta(
  state: ReleaseState,
  releasedInvoiceMinor: bigint,
): bigint {
  const reservedProgramMinor = maxBigint(
    state.programAmountMinor + state.adjustmentMinor,
    0n,
  );
  const releasedShareMinor = floorDiv(
    reservedProgramMinor * releasedInvoiceMinor,
    state.invoiceAmountMinor,
  );
  const stillOwedMinor = maxBigint(
    0n,
    releasedShareMinor - state.releasedProgramMinor,
  );
  return minBigint(remainingProgramOf(state), stillOwedMinor);
}
