import { DomainError } from '../errors/domain-error.js';

export const MoneyErrors = {
  unsupportedCurrency: (code: string, supported?: Iterable<string>) =>
    new DomainError(
      'UNSUPPORTED_CURRENCY',
      'validation',
      `Currency ${code} is not supported`,
      supported === undefined
        ? { currency: code }
        : { currency: code, supported: [...supported] },
    ),
  invalidAmount: (amount: string, currency: string, reason: string) =>
    new DomainError('INVALID_AMOUNT', 'validation', reason, {
      amount,
      currency,
    }),
  amountTooLarge: (currency: string, maxMajorUnits: bigint) =>
    new DomainError(
      'AMOUNT_TOO_LARGE',
      'validation',
      `Amount exceeds the maximum of ${maxMajorUnits} ${currency}`,
      { currency, max: maxMajorUnits.toString() },
    ),
};
