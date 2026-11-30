import { describe, expect, it } from 'vitest';
import { domainErrorCodeOf } from '../../test/support/catch-error.js';
import { currencyOf, type CurrencyCode } from '../common/money/currency.js';
import { Money } from '../common/money/money.js';
import { assertRateFresh, convertRoundingUp } from './conversion.js';
import { formatRate, parseRate, type FxRate } from './fx-rate.js';

const NOW = new Date('2026-11-26T12:00:00Z');

function buildFxRate(
  base: CurrencyCode,
  quote: CurrencyCode,
  value: string,
  asOf = NOW,
): FxRate {
  return { base, quote, rateScaled: parseRate(value), asOf };
}

function convert(
  amount: string,
  from: CurrencyCode,
  to: CurrencyCode,
  fx?: FxRate,
) {
  return convertRoundingUp(Money.parse(amount, from), currencyOf(to), fx);
}

describe('parseRate / formatRate', () => {
  it('round-trips 10 decimal places', () => {
    expect(parseRate('1.0834')).toBe(10834000000n);
    expect(formatRate(parseRate('155.2'))).toBe('155.2000000000');
    expect(formatRate(parseRate('3.7593984962'))).toBe('3.7593984962');
  });

  it('rejects rates below 1, malformed rates and more than 10 decimals', () => {
    expect(domainErrorCodeOf(() => parseRate('0.92'))).toBe('INVALID_FX_RATE');
    expect(domainErrorCodeOf(() => parseRate('-1'))).toBe('INVALID_FX_RATE');
    expect(domainErrorCodeOf(() => parseRate('1.12345678901'))).toBe(
      'INVALID_FX_RATE',
    );
    expect(domainErrorCodeOf(() => parseRate('1e2'))).toBe('INVALID_FX_RATE');
  });
});

describe('convertRoundingUp', () => {
  it('returns the same amount when currencies match', () => {
    const conversion = convert('1250.10', 'USD', 'USD');
    expect(conversion.result.toString()).toBe('1250.10');
  });

  it('converts in the stored direction and rounds up', () => {
    const conversion = convert(
      '1250.10',
      'EUR',
      'USD',
      buildFxRate('EUR', 'USD', '1.0834'),
    );
    expect(conversion.result.toJSON()).toEqual({
      amount: '1354.36',
      currency: 'USD',
    });
  });

  it('derives the inverse direction with one division, rounded up', () => {
    const conversion = convert(
      '1354.36',
      'USD',
      'EUR',
      buildFxRate('EUR', 'USD', '1.0834'),
    );
    expect(conversion.result.toString()).toBe('1250.11');
  });

  it('rounds up into a currency with fewer minor units (USD -> JPY)', () => {
    expect(
      convert(
        '10.00',
        'USD',
        'JPY',
        buildFxRate('USD', 'JPY', '155.2'),
      ).result.toString(),
    ).toBe('1552');
    expect(
      convert(
        '0.01',
        'USD',
        'JPY',
        buildFxRate('USD', 'JPY', '155.2'),
      ).result.toString(),
    ).toBe('2');
  });

  it('rounds up into currencies with more minor units (JPY -> USD, USD -> BHD)', () => {
    expect(
      convert(
        '1552',
        'JPY',
        'USD',
        buildFxRate('USD', 'JPY', '155.2'),
      ).result.toString(),
    ).toBe('10.00');
    expect(
      convert(
        '1',
        'JPY',
        'USD',
        buildFxRate('USD', 'JPY', '155.2'),
      ).result.toString(),
    ).toBe('0.01');
    expect(
      convert(
        '100.00',
        'USD',
        'BHD',
        buildFxRate('BHD', 'USD', '2.6596'),
      ).result.toString(),
    ).toBe('37.600');
  });

  it('never rounds below the exact value', () => {
    const fx = buildFxRate('EUR', 'USD', '1.0834');
    for (let cents = 1n; cents <= 2000n; cents += 7n) {
      const result = convertRoundingUp(
        Money.fromMinor(cents, 'EUR'),
        currencyOf('USD'),
        fx,
      ).result;
      expect(result.amountMinor * 10n ** 10n >= cents * fx.rateScaled).toBe(
        true,
      );
      expect(
        (result.amountMinor - 1n) * 10n ** 10n < cents * fx.rateScaled,
      ).toBe(true);
    }
  });

  it('stays exact for very large amounts', () => {
    const conversion = convert(
      '1000000000000.00',
      'EUR',
      'USD',
      buildFxRate('EUR', 'USD', '1.0834567891'),
    );
    expect(conversion.result.toString()).toBe('1083456789100.00');
  });

  it('rejects a conversion without a rate for the pair', () => {
    expect(domainErrorCodeOf(() => convert('1', 'EUR', 'USD'))).toBe(
      'FX_RATE_NOT_FOUND',
    );
    expect(
      domainErrorCodeOf(() =>
        convert('1', 'EUR', 'USD', buildFxRate('GBP', 'USD', '1.27')),
      ),
    ).toBe('FX_RATE_NOT_FOUND');
  });
});

describe('assertRateFresh', () => {
  it('accepts a rate within the allowed age and rejects an older one', () => {
    const fresh = buildFxRate(
      'EUR',
      'USD',
      '1.08',
      new Date(NOW.getTime() - 3_600_000),
    );
    expect(() => assertRateFresh(fresh, NOW, 86_400)).not.toThrow();
    const stale = buildFxRate(
      'EUR',
      'USD',
      '1.08',
      new Date(NOW.getTime() - 86_401_000),
    );
    expect(domainErrorCodeOf(() => assertRateFresh(stale, NOW, 86_400))).toBe(
      'FX_RATE_STALE',
    );
  });
});
