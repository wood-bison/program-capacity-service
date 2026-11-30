import { Injectable } from '@nestjs/common';
import { and, eq, or } from 'drizzle-orm';
import type { CurrencyCode } from '../common/money/currency.js';
import type { DbOrTx } from '../database/database.tokens.js';
import { fxRates } from '../database/schema.js';
import { parseRate, type FxRate } from './fx-rate.js';

@Injectable()
export class FxRateRepository {
  async findByPair(
    db: DbOrTx,
    from: CurrencyCode,
    to: CurrencyCode,
  ): Promise<FxRate | undefined> {
    const [row] = await db
      .select()
      .from(fxRates)
      .where(
        or(
          and(eq(fxRates.base, from), eq(fxRates.quote, to)),
          and(eq(fxRates.base, to), eq(fxRates.quote, from)),
        ),
      )
      .limit(1);
    if (row === undefined) return undefined;
    return {
      base: row.base as CurrencyCode,
      quote: row.quote as CurrencyCode,
      rateScaled: parseRate(row.rate),
      asOf: row.asOf,
    };
  }
}
