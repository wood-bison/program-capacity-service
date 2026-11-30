import {
  Global,
  Inject,
  Logger,
  Module,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { SERVICE_NAME } from '../config/defaults.js';
import type { Env } from '../config/env.schema.js';
import { ENV } from '../config/env.token.js';
import { InjectEnv } from '../config/env.token.js';
import { DRIZZLE, PG_POOL, type Database } from './database.tokens.js';
import { runMigrations } from './migrator.js';
import * as schema from './schema.js';
import { seedDemoData } from './seed.js';
import { TransactionRunner } from './transaction-runner.js';

const CONNECTION_TIMEOUT_MS = 5_000;
const IDLE_TIMEOUT_MS = 30_000;
const LOCK_TIMEOUT_MS = 5_000;

@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      inject: [ENV],
      useFactory: (env: Env) => {
        const pool = new Pool({
          connectionString: env.DATABASE_URL,
          max: env.DB_POOL_MAX,
          connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
          idleTimeoutMillis: IDLE_TIMEOUT_MS,
          lock_timeout: LOCK_TIMEOUT_MS,
          application_name: SERVICE_NAME,
        });
        const logger = new Logger('PgPool');
        pool.on('error', (error) =>
          logger.error({ err: error }, 'idle database client error'),
        );
        return pool;
      },
    },
    {
      provide: DRIZZLE,
      inject: [PG_POOL],
      useFactory: (pool: Pool): Database => drizzle({ client: pool, schema }),
    },
    TransactionRunner,
  ],
  exports: [DRIZZLE, PG_POOL, TransactionRunner],
})
export class DatabaseModule implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(DatabaseModule.name);

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(DRIZZLE) private readonly db: Database,
    @InjectEnv() private readonly env: Env,
  ) {}

  async onModuleInit(): Promise<void> {
    if (this.env.RUN_MIGRATIONS) {
      await runMigrations(this.pool);
      this.logger.log('database migrations applied');
    }
    if (this.env.SEED_DEMO_DATA) {
      await seedDemoData(this.db);
      this.logger.log('demo data seeded');
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
    this.logger.log('database pool closed');
  }
}
