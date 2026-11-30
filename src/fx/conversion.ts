import { ceilDiv } from '../common/money/bigint-math.js';
import type { Currency } from '../common/money/currency.js';
import { Money } from '../common/money/money.js';
import { MS_PER_SECOND } from '../common/time.js';
import { FxErrors } from './fx.errors.js';
import { RATE_SCALE, type FxRate } from './fx-rate.js';

export interface Conversion {
  readonly result: Money;
  readonly rate?: FxRate;
}

interface Ratio {
  numerator: bigint;
  denominator: bigint;
}

export function convertRoundingUp(
  source: Money,
  target: Currency,
  rate: FxRate | undefined,
): Conversion {
  if (source.code === target.code) {
    return { result: Money.fromMinor(source.amountMinor, target) };
  }
  const ratio = rate === undefined ? undefined : ratioFor(rate, source, target);
  if (ratio === undefined) {
    throw FxErrors.rateNotFound(source.code, target.code);
  }
  const exponentDiff = target.exponent - source.currency.exponent;
  const scaleUp = 10n ** BigInt(Math.max(exponentDiff, 0));
  const scaleDown = 10n ** BigInt(Math.max(-exponentDiff, 0));
  const minor = ceilDiv(
    source.amountMinor * ratio.numerator * scaleUp,
    ratio.denominator * scaleDown,
  );
  return {
    result: Money.fromMinor(minor, target),
    rate,
  };
}

function ratioFor(
  rate: FxRate,
  source: Money,
  target: Currency,
): Ratio | undefined {
  if (rate.base === source.code && rate.quote === target.code) {
    return {
      numerator: rate.rateScaled,
      denominator: RATE_SCALE,
    };
  }
  if (rate.base === target.code && rate.quote === source.code) {
    return {
      numerator: RATE_SCALE,
      denominator: rate.rateScaled,
    };
  }
  return undefined;
}

export function assertRateFresh(
  rate: FxRate,
  now: Date,
  maxAgeSeconds: number,
): void {
  const ageMs = now.getTime() - rate.asOf.getTime();
  if (ageMs > maxAgeSeconds * MS_PER_SECOND) {
    throw FxErrors.rateStale(rate, maxAgeSeconds);
  }
}
