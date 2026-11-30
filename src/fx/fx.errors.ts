import { DomainError } from '../common/errors/domain-error.js';

export const FxErrors = {
  rateNotFound: (from: string, to: string) =>
    new DomainError(
      'FX_RATE_NOT_FOUND',
      'validation',
      `No FX rate for ${from}/${to}`,
      { from, to },
    ),
  rateStale: (
    rate: { base: string; quote: string; asOf: Date },
    maxAgeSeconds: number,
  ) =>
    new DomainError(
      'FX_RATE_STALE',
      'validation',
      'FX rate is too old to use',
      {
        base: rate.base,
        quote: rate.quote,
        asOf: rate.asOf.toISOString(),
        maxAgeSeconds,
      },
    ),
  invalidRate: (rate: string, message = `Invalid FX rate ${rate}`) =>
    new DomainError('INVALID_FX_RATE', 'validation', message, { rate }),
};
