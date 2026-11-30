import { describe, expect, it } from 'vitest';
import {
  computeRelease,
  remainingProgramOf,
  type ReleaseState,
} from './release-math.js';

function buildReleaseState(
  invoiceMinor: bigint,
  programMinor: bigint,
  adjustmentMinor = 0n,
): ReleaseState {
  return {
    invoiceAmountMinor: invoiceMinor,
    programAmountMinor: programMinor,
    adjustmentMinor,
    releasedInvoiceMinor: 0n,
    releasedProgramMinor: 0n,
  };
}

function applyRelease(
  state: ReleaseState,
  invoiceMinor: bigint,
): [ReleaseState, bigint] {
  const step = computeRelease(state, invoiceMinor);
  return [
    {
      ...state,
      releasedInvoiceMinor: step.releasedInvoiceMinor,
      releasedProgramMinor: step.releasedProgramMinor,
    },
    step.deltaProgramMinor,
  ];
}

describe('computeRelease', () => {
  it('releases everything in one full release', () => {
    const step = computeRelease(buildReleaseState(125010n, 135436n), 125010n);
    expect(step.deltaProgramMinor).toBe(135436n);
    expect(step.isFullyReleased).toBe(true);
  });

  it('returns exactly the reserved amount over three partial releases', () => {
    let state = buildReleaseState(10000n, 10834n);
    const deltas: bigint[] = [];
    for (const invoiceMinor of [3333n, 3333n, 3334n]) {
      const [next, delta] = applyRelease(state, invoiceMinor);
      state = next;
      deltas.push(delta);
    }
    expect(deltas).toEqual([3610n, 3611n, 3613n]);
    expect(deltas.reduce((sum, delta) => sum + delta)).toBe(10834n);
    expect(remainingProgramOf(state)).toBe(0n);
  });

  it('releases the adjusted amount when the reconciliation adjustment is negative', () => {
    let state = buildReleaseState(10000n, 10000n, -3000n);
    let delta: bigint;
    [state, delta] = applyRelease(state, 5000n);
    expect(delta).toBe(3500n);
    [state, delta] = applyRelease(state, 5000n);
    expect(delta).toBe(3500n);
    expect(remainingProgramOf(state)).toBe(0n);
  });

  it('releases the adjusted amount when the reconciliation adjustment is positive', () => {
    let state = buildReleaseState(10000n, 10000n, 500n);
    let total = 0n;
    for (const invoiceMinor of [2500n, 2500n, 5000n]) {
      const [next, delta] = applyRelease(state, invoiceMinor);
      state = next;
      total += delta;
    }
    expect(total).toBe(10500n);
    expect(remainingProgramOf(state)).toBe(0n);
  });

  it('handles an adjustment that arrives between partial releases', () => {
    let state = buildReleaseState(10000n, 10000n);
    let first: bigint;
    [state, first] = applyRelease(state, 5000n);
    expect(first).toBe(5000n);
    state = { ...state, adjustmentMinor: -4000n };
    const [afterSecond, second] = applyRelease(state, 2500n);
    expect(second).toBe(0n);
    const [afterLast, last] = applyRelease(afterSecond, 2500n);
    expect(last).toBe(1000n);
    expect(remainingProgramOf(afterLast)).toBe(0n);
  });

  it('never returns a negative delta and always ends at zero (random sequences)', () => {
    let seed = 42;
    const nextRandom = (max: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % max;
    };
    for (let run = 0; run < 500; run += 1) {
      const invoiceMinor = BigInt(1 + nextRandom(1_000_000));
      const programMinor = BigInt(1 + nextRandom(2_000_000));
      const adjustmentMinor = BigInt(nextRandom(1000) - 500);
      let state = buildReleaseState(
        invoiceMinor,
        programMinor,
        programMinor + adjustmentMinor < 0n ? -programMinor : adjustmentMinor,
      );
      let total = 0n;
      while (state.releasedInvoiceMinor < invoiceMinor) {
        const unreleasedMinor = invoiceMinor - state.releasedInvoiceMinor;
        const releaseMinor =
          unreleasedMinor === 1n
            ? 1n
            : 1n + BigInt(nextRandom(Number(unreleasedMinor)));
        const [next, delta] = applyRelease(state, releaseMinor);
        expect(delta >= 0n).toBe(true);
        expect(remainingProgramOf(next) >= 0n).toBe(true);
        state = next;
        total += delta;
      }
      expect(remainingProgramOf(state)).toBe(0n);
      expect(total).toBe(programMinor + state.adjustmentMinor);
    }
  });

  it('rejects a release above the invoice amount or not positive', () => {
    expect(() => computeRelease(buildReleaseState(100n, 100n), 101n)).toThrow(
      RangeError,
    );
    expect(() => computeRelease(buildReleaseState(100n, 100n), 0n)).toThrow(
      RangeError,
    );
  });
});
