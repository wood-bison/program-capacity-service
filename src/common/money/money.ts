import { currencyOf, type Currency, type CurrencyCode } from './currency.js';
import { MoneyErrors } from './money.errors.js';

export const MAX_MAJOR_UNITS = 1_000_000_000_000n;

const DECIMAL_PATTERN = /^(0|[1-9][0-9]*)(?:\.([0-9]+))?$/;
const NEGATIVE_DECIMAL_PATTERN = /^-(0|[1-9][0-9]*)(?:\.([0-9]+))?$/;

export interface MoneyJson {
  amount: string;
  currency: CurrencyCode;
}

export class Money {
  private constructor(
    readonly amountMinor: bigint,
    readonly currency: Currency,
  ) {}

  static fromMinor(
    amountMinor: bigint,
    currency: CurrencyCode | Currency,
  ): Money {
    const resolved =
      typeof currency === 'string' ? currencyOf(currency) : currency;
    return new Money(amountMinor, resolved);
  }

  static json(
    amountMinor: bigint,
    currency: CurrencyCode | Currency,
  ): MoneyJson {
    return Money.fromMinor(amountMinor, currency).toJSON();
  }

  static parse(amount: string, currencyCode: string): Money {
    const currency = currencyOf(currencyCode);
    if (NEGATIVE_DECIMAL_PATTERN.test(amount)) {
      throw MoneyErrors.invalidAmount(
        amount,
        currency.code,
        'Amount must not be negative',
      );
    }
    const match = DECIMAL_PATTERN.exec(amount);
    if (match === null) {
      throw MoneyErrors.invalidAmount(
        amount,
        currency.code,
        'Amount must be a plain decimal string',
      );
    }
    const whole = match[1]!;
    const fraction = match[2] ?? '';
    if (fraction.length > currency.exponent) {
      throw MoneyErrors.invalidAmount(
        amount,
        currency.code,
        `${currency.code} allows at most ${currency.exponent} decimal places`,
      );
    }
    const minor =
      BigInt(whole) * currency.scale +
      BigInt(fraction.padEnd(currency.exponent, '0') || '0');
    const money = new Money(minor, currency);
    money.assertWithinLimit();
    return money;
  }

  static parsePositive(amount: string, currencyCode: string): Money {
    const money = Money.parse(amount, currencyCode);
    if (money.amountMinor <= 0n) {
      throw MoneyErrors.invalidAmount(
        amount,
        money.code,
        'Amount must be greater than zero',
      );
    }
    return money;
  }

  get code(): CurrencyCode {
    return this.currency.code;
  }

  toString(): string {
    const negative = this.amountMinor < 0n;
    const abs = negative ? -this.amountMinor : this.amountMinor;
    const whole = abs / this.currency.scale;
    const sign = negative ? '-' : '';
    if (this.currency.exponent === 0) return `${sign}${whole}`;
    const fraction = (abs % this.currency.scale)
      .toString()
      .padStart(this.currency.exponent, '0');
    return `${sign}${whole}.${fraction}`;
  }

  toJSON(): MoneyJson {
    return { amount: this.toString(), currency: this.code };
  }

  private assertWithinLimit(): void {
    if (this.amountMinor > MAX_MAJOR_UNITS * this.currency.scale) {
      throw MoneyErrors.amountTooLarge(this.code, MAX_MAJOR_UNITS);
    }
  }
}
