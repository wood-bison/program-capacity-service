import type { CurrencyCode } from '../common/money/currency.js';
import { FxErrors } from './fx.errors.js';

const RATE_DECIMALS = 10;
export const RATE_SCALE = 10n ** BigInt(RATE_DECIMALS);

const RATE_PATTERN = /^(0|[1-9][0-9]{0,9})(?:\.([0-9]{1,10}))?$/;

export interface FxRate {
  readonly base: CurrencyCode;
  readonly quote: CurrencyCode;
  readonly rateScaled: bigint;
  readonly asOf: Date;
}

export function parseRate(value: string): bigint {
  const match = RATE_PATTERN.exec(value);
  if (match === null) {
    throw FxErrors.invalidRate(value);
  }
  const scaled =
    BigInt(match[1]!) * RATE_SCALE +
    BigInt((match[2] ?? '').padEnd(RATE_DECIMALS, '0'));
  if (scaled < RATE_SCALE) {
    throw FxErrors.invalidRate(
      value,
      'FX rates are stored in the direction where the rate is >= 1',
    );
  }
  return scaled;
}

export function formatRate(rateScaled: bigint): string {
  const whole = rateScaled / RATE_SCALE;
  const fraction = (rateScaled % RATE_SCALE)
    .toString()
    .padStart(RATE_DECIMALS, '0');
  return `${whole}.${fraction}`;
}
