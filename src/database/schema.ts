import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  index,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { changeSources } from '../capacity/domain/models.js';
import type { CurrencyCode } from '../common/money/currency.js';
import { programStatuses } from '../capacity/domain/models.js';
import {
  closeReasons,
  reservationStatuses,
} from '../capacity/domain/models.js';
import type { ChangeSource } from '../capacity/domain/models.js';
import type { ProgramStatus } from '../capacity/domain/models.js';
import type {
  CloseReason,
  ReservationStatus,
} from '../capacity/domain/models.js';

const minor = (name: string) => bigint(name, { mode: 'bigint' });
const zeroMinor = (name: string) =>
  minor(name)
    .notNull()
    .default(sql`0`);
const currencyCode = (name: string) =>
  char(name, { length: 3 }).$type<CurrencyCode>();
const tstz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: 'date' });

export const movementTypes = [
  'RESERVE',
  'RELEASE',
  'LIMIT_CHANGE',
  'RECONCILIATION_ADJUSTMENT',
  'RECONCILIATION_RELEASE',
] as const;
export type MovementType = (typeof movementTypes)[number];

const inList = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '));

export const programs = pgTable(
  'programs',
  {
    id: text('id').primaryKey(),
    currency: currencyCode('currency').notNull(),
    limitMinor: minor('limit_minor').notNull(),
    reservedMinor: zeroMinor('reserved_minor'),
    status: text('status').$type<ProgramStatus>().notNull(),
    treasuryVersion: zeroMinor('treasury_version'),
    lastReconciledAsOf: tstz('last_reconciled_as_of'),
    createdAt: tstz('created_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('programs_limit_non_negative', sql`${t.limitMinor} >= 0`),
    check('programs_reserved_non_negative', sql`${t.reservedMinor} >= 0`),
    check(
      'programs_status_valid',
      sql`${t.status} in (${inList(programStatuses)})`,
    ),
    check('programs_currency_iso', sql`${t.currency} ~ '^[A-Z]{3}$'`),
  ],
);

export const reservations = pgTable(
  'reservations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    programId: text('program_id')
      .notNull()
      .references(() => programs.id),
    invoiceId: text('invoice_id').notNull(),
    status: text('status').$type<ReservationStatus>().notNull(),
    invoiceAmountMinor: minor('invoice_amount_minor').notNull(),
    invoiceCurrency: currencyCode('invoice_currency').notNull(),
    fxBase: currencyCode('fx_base'),
    fxQuote: currencyCode('fx_quote'),
    fxRate: numeric('fx_rate', { precision: 20, scale: 10 }),
    fxRateAsOf: tstz('fx_rate_as_of'),
    programAmountMinor: minor('program_amount_minor').notNull(),
    adjustmentMinor: zeroMinor('adjustment_minor'),
    releasedInvoiceMinor: zeroMinor('released_invoice_minor'),
    releasedProgramMinor: zeroMinor('released_program_minor'),
    closeReason: text('close_reason').$type<CloseReason>(),
    lastLocalChangeAt: tstz('last_local_change_at').notNull().defaultNow(),
    createdAt: tstz('created_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    unique('reservations_program_invoice_unique').on(t.programId, t.invoiceId),
    index('reservations_program_status_idx').on(t.programId, t.status),
    check(
      'reservations_invoice_amount_positive',
      sql`${t.invoiceAmountMinor} > 0`,
    ),
    check(
      'reservations_program_amount_positive',
      sql`${t.programAmountMinor} > 0`,
    ),
    check(
      'reservations_released_invoice_range',
      sql`${t.releasedInvoiceMinor} >= 0 and ${t.releasedInvoiceMinor} <= ${t.invoiceAmountMinor}`,
    ),
    check(
      'reservations_released_program_non_negative',
      sql`${t.releasedProgramMinor} >= 0`,
    ),
    check(
      'reservations_remaining_non_negative',
      sql`${t.programAmountMinor} + ${t.adjustmentMinor} - ${t.releasedProgramMinor} >= 0`,
    ),
    check(
      'reservations_status_valid',
      sql`${t.status} in (${inList(reservationStatuses)})`,
    ),
    check(
      'reservations_close_reason_valid',
      sql`${t.closeReason} is null or ${t.closeReason} in (${inList(closeReasons)})`,
    ),
    check(
      'reservations_fx_complete',
      sql`(${t.fxRate} is null) = (${t.fxBase} is null)
        and (${t.fxRate} is null) = (${t.fxQuote} is null)
        and (${t.fxRate} is null) = (${t.fxRateAsOf} is null)`,
    ),
  ],
);

export const releases = pgTable(
  'releases',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reservationId: uuid('reservation_id')
      .notNull()
      .references(() => reservations.id),
    releaseId: text('release_id').notNull(),
    invoiceAmountMinor: minor('invoice_amount_minor').notNull(),
    programAmountMinor: minor('program_amount_minor').notNull(),
    requestedFull: boolean('requested_full').notNull().default(false),
    source: text('source').$type<ChangeSource>().notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('releases_reservation_release_unique').on(
      t.reservationId,
      t.releaseId,
    ),
    check('releases_invoice_amount_positive', sql`${t.invoiceAmountMinor} > 0`),
    check(
      'releases_program_amount_non_negative',
      sql`${t.programAmountMinor} >= 0`,
    ),
    check(
      'releases_source_valid',
      sql`${t.source} in (${inList(changeSources)})`,
    ),
  ],
);

export const capacityMovements = pgTable(
  'capacity_movements',
  {
    id: bigint('id', { mode: 'bigint' })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    programId: text('program_id')
      .notNull()
      .references(() => programs.id),
    reservationId: uuid('reservation_id').references(() => reservations.id),
    type: text('type').$type<MovementType>().notNull(),
    deltaReservedMinor: zeroMinor('delta_reserved_minor'),
    deltaLimitMinor: zeroMinor('delta_limit_minor'),
    source: text('source').$type<ChangeSource>().notNull(),
    ref: text('ref'),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('capacity_movements_program_created_idx').on(
      t.programId,
      t.createdAt,
    ),
    check(
      'capacity_movements_type_valid',
      sql`${t.type} in (${inList(movementTypes)})`,
    ),
    check(
      'capacity_movements_source_valid',
      sql`${t.source} in (${inList(changeSources)})`,
    ),
  ],
);

export const fxRates = pgTable(
  'fx_rates',
  {
    base: char('base', { length: 3 }).notNull(),
    quote: char('quote', { length: 3 }).notNull(),
    rate: numeric('rate', { precision: 20, scale: 10 }).notNull(),
    asOf: tstz('as_of').notNull(),
  },
  (t) => [
    primaryKey({ name: 'fx_rates_pk', columns: [t.base, t.quote] }),
    uniqueIndex('fx_rates_pair_unique').on(
      sql`least(${t.base}, ${t.quote})`,
      sql`greatest(${t.base}, ${t.quote})`,
    ),
    check('fx_rates_rate_at_least_one', sql`${t.rate} >= 1`),
    check('fx_rates_distinct_currencies', sql`${t.base} <> ${t.quote}`),
  ],
);

export const processedMessages = pgTable(
  'processed_messages',
  {
    messageId: text('message_id').primaryKey(),
    topic: text('topic').notNull(),
    processedAt: tstz('processed_at').notNull().defaultNow(),
  },
  (t) => [index('processed_messages_processed_at_idx').on(t.processedAt)],
);

export const outbox = pgTable(
  'outbox',
  {
    id: bigint('id', { mode: 'bigint' })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    topic: text('topic').notNull(),
    key: text('key').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    correlationId: text('correlation_id'),
    createdAt: tstz('created_at').notNull().defaultNow(),
    publishedAt: tstz('published_at'),
  },
  (t) => [
    index('outbox_unpublished_idx')
      .on(t.id)
      .where(sql`${t.publishedAt} is null`),
    index('outbox_published_at_idx')
      .on(t.publishedAt)
      .where(sql`${t.publishedAt} is not null`),
  ],
);
