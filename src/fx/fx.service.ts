import { Injectable } from '@nestjs/common';
import type { Currency } from '../common/money/currency.js';
import type { Money } from '../common/money/money.js';
import type { Env } from '../config/env.schema.js';
import { InjectEnv } from '../config/env.token.js';
import type { DbOrTx } from '../database/database.tokens.js';
import {
  assertRateFresh,
  convertRoundingUp,
  type Conversion,
} from './conversion.js';
import { FxRateRepository } from './fx-rate.repository.js';

@Injectable()
export class FxService {
  constructor(
    private readonly rates: FxRateRepository,
    @InjectEnv() private readonly env: Env,
  ) {}

  async convertForReservation(
    db: DbOrTx,
    amount: Money,
    target: Currency,
  ): Promise<Conversion> {
    if (amount.code === target.code)
      return convertRoundingUp(amount, target, undefined);
    const rate = await this.rates.findByPair(db, amount.code, target.code);
    if (rate !== undefined) {
      assertRateFresh(rate, new Date(), this.env.FX_MAX_AGE_SECONDS);
    }
    return convertRoundingUp(amount, target, rate);
  }
}
