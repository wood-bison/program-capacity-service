import { describe, expect, it } from 'vitest';
import { domainErrorCodeOf } from '../../../test/support/catch-error.js';
import { currencyOf, isKnownCurrency } from './currency.js';
import { MAX_MAJOR_UNITS, Money } from './money.js';

describe('currency registry', () => {
  it('returns ISO 4217 exponents', () => {
    expect(currencyOf('JPY').exponent).toBe(0);
    expect(currencyOf('USD').exponent).toBe(2);
    expect(currencyOf('BHD').exponent).toBe(3);
    expect(currencyOf('BHD').scale).toBe(1000n);
  });

  it('rejects unknown codes', () => {
    expect(isKnownCurrency('XYZ')).toBe(false);
    expect(domainErrorCodeOf(() => currencyOf('XYZ'))).toBe(
      'UNSUPPORTED_CURRENCY',
    );
  });
});

describe('Money.parse', () => {
  it.each([
    ['1250.10', 'EUR', 125010n],
    ['1250.1', 'EUR', 125010n],
    ['1250', 'EUR', 125000n],
    ['0.01', 'USD', 1n],
    ['0', 'USD', 0n],
    ['1250', 'JPY', 1250n],
    ['1.234', 'BHD', 1234n],
    ['1.2', 'BHD', 1200n],
  ])('parses %s %s into %s minor units', (amount, currency, minor) => {
    expect(Money.parse(amount, currency).amountMinor).toBe(minor);
  });

  it.each([
    ['10.001', 'USD'],
    ['1.5', 'JPY'],
    ['1.2345', 'BHD'],
  ])(
    'rejects %s %s: more decimals than the currency allows',
    (amount, currency) => {
      expect(domainErrorCodeOf(() => Money.parse(amount, currency))).toBe(
        'INVALID_AMOUNT',
      );
    },
  );

  it.each([
    '-1',
    '+1',
    '1e5',
    ' 1',
    '1 ',
    '01.5',
    '1.',
    '.5',
    '1,5',
    '',
    'abc',
    '0x10',
    'Infinity',
    'NaN',
  ])('rejects malformed input %j', (amount) => {
    expect(domainErrorCodeOf(() => Money.parse(amount, 'USD'))).toBe(
      'INVALID_AMOUNT',
    );
  });

  it('says a negative amount is negative', () => {
    expect(() => Money.parse('-1.50', 'USD')).toThrow(
      'Amount must not be negative',
    );
  });

  it('keeps precision beyond Number.MAX_SAFE_INTEGER', () => {
    const money = Money.fromMinor(9007199254740993n, 'USD');
    expect(money.toString()).toBe('90071992547409.93');
    expect(Number(9007199254740993n)).toBe(9007199254740992);
  });

  it('accepts the maximum amount and rejects anything above it', () => {
    expect(Money.parse(MAX_MAJOR_UNITS.toString(), 'USD').toString()).toBe(
      '1000000000000.00',
    );
    expect(
      domainErrorCodeOf(() => Money.parse('1000000000000.01', 'USD')),
    ).toBe('AMOUNT_TOO_LARGE');
  });

  it('rejects zero in parsePositive', () => {
    expect(domainErrorCodeOf(() => Money.parsePositive('0.00', 'USD'))).toBe(
      'INVALID_AMOUNT',
    );
    expect(Money.parsePositive('0.01', 'USD').amountMinor).toBe(1n);
  });

  it('rejects an unsupported currency before parsing', () => {
    expect(domainErrorCodeOf(() => Money.parse('1', 'XYZ'))).toBe(
      'UNSUPPORTED_CURRENCY',
    );
  });
});

describe('Money formatting', () => {
  it('formats with the exact number of decimals per currency', () => {
    expect(Money.fromMinor(5n, 'USD').toString()).toBe('0.05');
    expect(Money.fromMinor(-5n, 'USD').toString()).toBe('-0.05');
    expect(Money.fromMinor(1250n, 'JPY').toString()).toBe('1250');
    expect(Money.fromMinor(7n, 'BHD').toString()).toBe('0.007');
  });

  it('serializes to JSON without bigint errors', () => {
    expect(() => JSON.stringify({ raw: 1n })).toThrow(TypeError);
    expect(JSON.stringify({ total: Money.parse('1250.10', 'EUR') })).toBe(
      '{"total":{"amount":"1250.10","currency":"EUR"}}',
    );
  });
});
