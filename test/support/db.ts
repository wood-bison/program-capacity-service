import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { inject } from 'vitest';
import type { ProgramStatus } from '../../src/capacity/domain/models.js';
import type { CurrencyCode } from '../../src/common/money/currency.js';
import type { Database } from '../../src/database/database.tokens.js';
import * as schema from '../../src/database/schema.js';

export interface TestDb {
  pool: Pool;
  db: Database;
  close(): Promise<void>;
}

export function openTestDb(): TestDb {
  const pool = new Pool({ connectionString: inject('databaseUrl'), max: 5 });
  const db = drizzle({ client: pool, schema });
  return { pool, db, close: () => pool.end() };
}

export function uniqueId(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

export async function createProgram(
  db: Database,
  values: {
    id?: string;
    currency: CurrencyCode;
    limitMinor: bigint;
    status?: ProgramStatus;
  },
): Promise<string> {
  const id = values.id ?? uniqueId('prg-test');
  await db.insert(schema.programs).values({
    id,
    currency: values.currency,
    limitMinor: values.limitMinor,
    status: values.status ?? 'ACTIVE',
  });
  return id;
}

export async function readCapacityInvariant(
  db: Database,
  programId: string,
): Promise<{ reserved: bigint; sumOfRemaining: bigint }> {
  const result = await db.execute<{ reserved: string; remaining: string }>(sql`
    select p.reserved_minor::text as reserved,
           coalesce(sum(r.program_amount_minor + r.adjustment_minor - r.released_program_minor)
                    filter (where r.status <> 'RELEASED'), 0)::text as remaining
    from programs p
    left join reservations r on r.program_id = p.id
    where p.id = ${programId}
    group by p.reserved_minor`);
  const row = result.rows[0]!;
  return {
    reserved: BigInt(row.reserved),
    sumOfRemaining: BigInt(row.remaining),
  };
}

export function countMigrations(): number {
  const journal = JSON.parse(
    readFileSync(
      resolve(import.meta.dirname, '../../drizzle/meta/_journal.json'),
      'utf8',
    ),
  ) as { entries: unknown[] };
  return journal.entries.length;
}
