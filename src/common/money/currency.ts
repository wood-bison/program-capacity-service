import { MoneyErrors } from './money.errors.js';

const MINOR_UNIT_EXPONENTS = {
  AUD: 2,
  BHD: 3,
  CAD: 2,
  CHF: 2,
  CNY: 2,
  EUR: 2,
  GBP: 2,
  HKD: 2,
  JOD: 3,
  JPY: 0,
  KRW: 0,
  KWD: 3,
  NOK: 2,
  OMR: 3,
  PLN: 2,
  SEK: 2,
  SGD: 2,
  TND: 3,
  USD: 2,
} as const satisfies Record<string, number>;

export type CurrencyCode = keyof typeof MINOR_UNIT_EXPONENTS;

export const KNOWN_CURRENCIES = Object.keys(
  MINOR_UNIT_EXPONENTS,
) as CurrencyCode[];

export interface Currency {
  readonly code: CurrencyCode;
  readonly exponent: number;
  readonly scale: bigint;
}

const CURRENCIES_BY_CODE = new Map<string, Currency>(
  KNOWN_CURRENCIES.map((code) => [
    code,
    Object.freeze({
      code,
      exponent: MINOR_UNIT_EXPONENTS[code],
      scale: 10n ** BigInt(MINOR_UNIT_EXPONENTS[code]),
    }),
  ]),
);

export function isKnownCurrency(code: string): code is CurrencyCode {
  return CURRENCIES_BY_CODE.has(code);
}

export function currencyOf(code: string): Currency {
  const currency = CURRENCIES_BY_CODE.get(code);
  if (currency === undefined) throw MoneyErrors.unsupportedCurrency(code);
  return currency;
}
