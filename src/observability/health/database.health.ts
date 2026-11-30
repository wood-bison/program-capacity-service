import { Inject, Injectable } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';
import type { Pool } from 'pg';
import { withTimeout } from '../../common/async.js';
import { errorMessage } from '../../common/errors/error-message.js';
import { PG_POOL } from '../../database/database.tokens.js';

const QUERY_TIMEOUT_MS = 2_000;

@Injectable()
export class DatabaseHealthIndicator {
  constructor(
    private readonly indicators: HealthIndicatorService,
    @Inject(PG_POOL) private readonly pool: Pool,
  ) {}

  async check(key = 'database') {
    const indicator = this.indicators.check(key);
    try {
      await withTimeout(
        this.pool.query('select 1'),
        QUERY_TIMEOUT_MS,
        'database query timed out',
      );
      return indicator.up();
    } catch (error) {
      return indicator.down({ message: errorMessage(error) });
    }
  }
}
