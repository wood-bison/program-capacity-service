import { Injectable } from '@nestjs/common';
import type { CurrencyCode } from '../../common/money/currency.js';
import { MoneyErrors } from '../../common/money/money.errors.js';
import { Money } from '../../common/money/money.js';
import type { MoneyInput } from '../../common/validation/schemas.js';
import type { Env } from '../../config/env.schema.js';
import { InjectEnv } from '../../config/env.token.js';

@Injectable()
export class CurrencyPolicy {
  private readonly supported: ReadonlySet<string>;

  constructor(@InjectEnv() env: Env) {
    this.supported = new Set(env.SUPPORTED_CURRENCIES);
  }

  parseMoney({ amount, currency }: MoneyInput): Money {
    this.assertSupported(currency);
    return Money.parse(amount, currency);
  }

  parsePositiveMoney({ amount, currency }: MoneyInput): Money {
    this.assertSupported(currency);
    return Money.parsePositive(amount, currency);
  }

  private assertSupported(code: string): asserts code is CurrencyCode {
    if (!this.supported.has(code)) {
      throw MoneyErrors.unsupportedCurrency(code, this.supported);
    }
  }
}
