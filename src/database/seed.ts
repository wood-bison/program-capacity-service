import { sql } from 'drizzle-orm';
import type { Database, DbOrTx } from './database.tokens.js';
import { fxRates, programs } from './schema.js';

export const DEMO_PROGRAMS = [
  { id: 'prg-usd-1', currency: 'USD', limitMinor: 10_000_000_00n },
  { id: 'prg-eur-1', currency: 'EUR', limitMinor: 5_000_000_00n },
  { id: 'prg-jpy-1', currency: 'JPY', limitMinor: 1_000_000_000n },
] as const;

export const DEMO_FX_RATES = [
  { base: 'EUR', quote: 'USD', rate: '1.0834000000' },
  { base: 'GBP', quote: 'USD', rate: '1.2650000000' },
  { base: 'BHD', quote: 'USD', rate: '2.6596000000' },
  { base: 'USD', quote: 'JPY', rate: '155.2000000000' },
  { base: 'GBP', quote: 'EUR', rate: '1.1676000000' },
  { base: 'BHD', quote: 'EUR', rate: '2.4548000000' },
  { base: 'EUR', quote: 'JPY', rate: '168.1500000000' },
  { base: 'GBP', quote: 'JPY', rate: '196.3300000000' },
  { base: 'BHD', quote: 'JPY', rate: '412.7700000000' },
  { base: 'BHD', quote: 'GBP', rate: '2.1024000000' },
] as const;

export async function seedDemoData(db: Database): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .insert(programs)
      .values(DEMO_PROGRAMS.map((p) => ({ ...p, status: 'ACTIVE' as const })))
      .onConflictDoNothing({ target: programs.id });
    await refreshDemoFxRates(tx);
  });
}

export async function refreshDemoFxRates(db: DbOrTx): Promise<void> {
  await db
    .insert(fxRates)
    .values(DEMO_FX_RATES.map((r) => ({ ...r, asOf: sql`now()` })))
    .onConflictDoUpdate({
      target: [fxRates.base, fxRates.quote],
      set: { rate: sql`excluded.rate`, asOf: sql`excluded.as_of` },
    });
}
