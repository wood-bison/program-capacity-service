import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/database/database.tokens.js';
import { runMigrations } from '../../src/database/migrator.js';
import * as schema from '../../src/database/schema.js';
import {
  DEMO_FX_RATES,
  DEMO_PROGRAMS,
  seedDemoData,
} from '../../src/database/seed.js';
import { countMigrations, openTestDb, type TestDb } from '../support/db.js';

async function sqlStateOf(
  promise: Promise<unknown>,
): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    const cause = (error as { cause?: { code?: string } }).cause;
    return cause?.code ?? (error as { code?: string }).code;
  }
  return undefined;
}

describe('database schema (real Postgres)', () => {
  let testDb: TestDb;
  let db: Database;

  beforeAll(async () => {
    testDb = openTestDb();
    db = testDb.db;
    await Promise.all([
      runMigrations(testDb.pool),
      runMigrations(testDb.pool),
      runMigrations(testDb.pool),
    ]);
  });

  afterAll(async () => {
    await testDb.close();
  });

  it('seeds demo data idempotently and refreshes FX rates', async () => {
    await db
      .insert(schema.programs)
      .values({
        id: 'prg-int-constraints',
        currency: 'USD',
        limitMinor: 1000n,
        status: 'ACTIVE',
      })
      .onConflictDoNothing();
    await seedDemoData(db);
    const first = await db.select().from(schema.fxRates);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await seedDemoData(db);
    const second = await db.select().from(schema.fxRates);

    const programs = await db.select().from(schema.programs);
    expect(
      programs.filter((program) =>
        DEMO_PROGRAMS.some((demo) => demo.id === program.id),
      ),
    ).toHaveLength(DEMO_PROGRAMS.length);
    expect(second).toHaveLength(DEMO_FX_RATES.length);
    expect(second[0]!.asOf.getTime()).toBeGreaterThan(first[0]!.asOf.getTime());
  });

  it('round-trips bigint beyond 2^53 and returns numeric as a string', async () => {
    await db.insert(schema.programs).values({
      id: 'prg-big',
      currency: 'USD',
      limitMinor: 9007199254740993n,
      status: 'ACTIVE',
    });
    const [row] = await db
      .select()
      .from(schema.programs)
      .where(eq(schema.programs.id, 'prg-big'));
    expect(row!.limitMinor).toBe(9007199254740993n);

    const [rate] = await db.select().from(schema.fxRates).limit(1);
    expect(typeof rate!.rate).toBe('string');
  });

  it('enforces money and status constraints in the database', async () => {
    expect(
      await sqlStateOf(
        db.insert(schema.programs).values({
          id: 'prg-negative',
          currency: 'USD',
          limitMinor: -1n,
          status: 'ACTIVE',
        }),
      ),
    ).toBe('23514');
    expect(
      await sqlStateOf(
        db.insert(schema.programs).values({
          id: 'prg-bad-status',
          currency: 'USD',
          limitMinor: 1n,
          status: 'OPEN' as never,
        }),
      ),
    ).toBe('23514');
    expect(
      await sqlStateOf(
        db
          .update(schema.programs)
          .set({ reservedMinor: -5n })
          .where(eq(schema.programs.id, 'prg-int-constraints')),
      ),
    ).toBe('23514');
  });

  it('keeps one FX row per pair and only rates >= 1', async () => {
    expect(
      await sqlStateOf(
        db.insert(schema.fxRates).values({
          base: 'USD',
          quote: 'EUR',
          rate: '1.0000000000',
          asOf: new Date(),
        }),
      ),
    ).toBe('23505');
    expect(
      await sqlStateOf(
        db.insert(schema.fxRates).values({
          base: 'CHF',
          quote: 'SEK',
          rate: '0.5000000000',
          asOf: new Date(),
        }),
      ),
    ).toBe('23514');
  });

  it('rejects a negative remaining amount and a second reservation of the same invoice', async () => {
    const [reservation] = await db
      .insert(schema.reservations)
      .values({
        programId: 'prg-int-constraints',
        invoiceId: 'inv-constraint',
        status: 'RESERVED',
        invoiceAmountMinor: 100n,
        invoiceCurrency: 'USD',
        programAmountMinor: 100n,
      })
      .returning();
    expect(
      await sqlStateOf(
        db
          .update(schema.reservations)
          .set({ releasedProgramMinor: 101n })
          .where(eq(schema.reservations.id, reservation!.id)),
      ),
    ).toBe('23514');
    expect(
      await sqlStateOf(
        db.insert(schema.reservations).values({
          programId: 'prg-int-constraints',
          invoiceId: 'inv-constraint',
          status: 'RESERVED',
          invoiceAmountMinor: 1n,
          invoiceCurrency: 'USD',
          programAmountMinor: 1n,
        }),
      ),
    ).toBe('23505');
  });

  it('requires all FX fields together on a reservation', async () => {
    expect(
      await sqlStateOf(
        db.insert(schema.reservations).values({
          programId: 'prg-int-constraints',
          invoiceId: 'inv-fx-partial',
          status: 'RESERVED',
          invoiceAmountMinor: 100n,
          invoiceCurrency: 'EUR',
          programAmountMinor: 109n,
          fxRate: '1.0834000000',
        }),
      ),
    ).toBe('23514');
  });

  it('applies every migration exactly once', async () => {
    const result = await db.execute(
      sql`select count(*)::int as count from drizzle.__drizzle_migrations`,
    );
    expect(result.rows[0]).toEqual({ count: countMigrations() });
  });
});
