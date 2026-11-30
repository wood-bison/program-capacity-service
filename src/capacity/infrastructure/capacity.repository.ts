import { Injectable } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { Env } from '../../config/env.schema.js';
import { InjectEnv } from '../../config/env.token.js';
import type { DbOrTx } from '../../database/database.tokens.js';
import {
  capacityMovements,
  outbox,
  programs,
  releases,
  reservations,
  type MovementType,
} from '../../database/schema.js';
import type { CapacityEvent } from '../application/capacity-events.js';
import { CapacityErrors } from '../domain/capacity.errors.js';
import type { ChangeSource } from '../domain/models.js';
import type {
  NewRelease,
  NewReservation,
  Program,
  Release,
  Reservation,
} from '../domain/models.js';

type Exactly<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type RowsMatchDomainModels = [
  Exactly<typeof programs.$inferSelect, Program>,
  Exactly<typeof reservations.$inferSelect, Reservation>,
  Exactly<typeof releases.$inferSelect, Release>,
];
[true, true, true] satisfies RowsMatchDomainModels;

const WALL_CLOCK_NOW = sql`clock_timestamp()`;
const TRANSACTION_START = sql`now()`;

export interface CapacityMovement {
  programId: string;
  reservationId?: string;
  type: MovementType;
  deltaReservedMinor?: bigint;
  deltaLimitMinor?: bigint;
  source: ChangeSource;
  ref?: string;
}

type TreasuryCorrection = Partial<
  Pick<
    Reservation,
    | 'status'
    | 'adjustmentMinor'
    | 'releasedInvoiceMinor'
    | 'releasedProgramMinor'
    | 'closeReason'
  >
>;

type ReleasedAmounts = Pick<
  Reservation,
  'status' | 'releasedInvoiceMinor' | 'releasedProgramMinor' | 'closeReason'
>;

@Injectable()
export class CapacityRepository {
  constructor(@InjectEnv() private readonly env: Env) {}

  async databaseNow(db: DbOrTx): Promise<Date> {
    const result = await db.execute<{ now: string }>(
      sql`select ${TRANSACTION_START}::text as now`,
    );
    return new Date(result.rows[0]!.now);
  }

  async getProgram(db: DbOrTx, programId: string): Promise<Program> {
    const [row] = await db
      .select()
      .from(programs)
      .where(eq(programs.id, programId));
    if (row === undefined) throw CapacityErrors.programNotFound(programId);
    return row;
  }

  async getLockedProgram(tx: DbOrTx, programId: string): Promise<Program> {
    const program = await this.lockProgram(tx, programId);
    if (program === undefined) throw CapacityErrors.programNotFound(programId);
    return program;
  }

  async lockProgram(
    tx: DbOrTx,
    programId: string,
  ): Promise<Program | undefined> {
    const [row] = await tx
      .select()
      .from(programs)
      .where(eq(programs.id, programId))
      .for('update');
    return row;
  }

  async insertProgramIfMissing(
    tx: DbOrTx,
    values: Pick<Program, 'id' | 'currency' | 'limitMinor' | 'status'>,
  ): Promise<void> {
    await tx
      .insert(programs)
      .values({ ...values, treasuryVersion: 0n })
      .onConflictDoNothing({ target: programs.id });
  }

  async updateProgramState(
    tx: DbOrTx,
    programId: string,
    values: Pick<Program, 'limitMinor' | 'status' | 'treasuryVersion'> & {
      lastReconciledAsOf?: Date;
    },
  ): Promise<Program> {
    const [row] = await tx
      .update(programs)
      .set({ ...values, updatedAt: TRANSACTION_START })
      .where(eq(programs.id, programId))
      .returning();
    return row!;
  }

  async reserveWithinLimit(
    tx: DbOrTx,
    programId: string,
    amountMinor: bigint,
  ): Promise<Program | undefined> {
    const [row] = await tx
      .update(programs)
      .set({
        reservedMinor: sql`${programs.reservedMinor} + ${amountMinor}::bigint`,
        updatedAt: TRANSACTION_START,
      })
      .where(
        and(
          eq(programs.id, programId),
          sql`${programs.limitMinor} - ${programs.reservedMinor} >= ${amountMinor}::bigint`,
        ),
      )
      .returning();
    return row;
  }

  async releaseReserved(
    tx: DbOrTx,
    programId: string,
    amountMinor: bigint,
  ): Promise<Program> {
    const [row] = await tx
      .update(programs)
      .set({
        reservedMinor: sql`${programs.reservedMinor} - ${amountMinor}::bigint`,
        updatedAt: TRANSACTION_START,
      })
      .where(eq(programs.id, programId))
      .returning();
    return row!;
  }

  async recalculateReserved(tx: DbOrTx, programId: string): Promise<Program> {
    const [row] = await tx
      .update(programs)
      .set({
        reservedMinor: sql`(
          select coalesce(sum(${reservations.programAmountMinor} + ${reservations.adjustmentMinor} - ${reservations.releasedProgramMinor}), 0)
          from ${reservations}
          where ${reservations.programId} = ${programId} and ${reservations.status} <> 'RELEASED'
        )`,
        updatedAt: TRANSACTION_START,
      })
      .where(eq(programs.id, programId))
      .returning();
    return row!;
  }

  async getReservation(
    db: DbOrTx,
    programId: string,
    invoiceId: string,
  ): Promise<Reservation> {
    const reservation = await this.findReservation(db, programId, invoiceId);
    if (reservation === undefined) {
      throw CapacityErrors.reservationNotFound(programId, invoiceId);
    }
    return reservation;
  }

  async findReservation(
    db: DbOrTx,
    programId: string,
    invoiceId: string,
  ): Promise<Reservation | undefined> {
    const [row] = await db
      .select()
      .from(reservations)
      .where(
        and(
          eq(reservations.programId, programId),
          eq(reservations.invoiceId, invoiceId),
        ),
      );
    return row;
  }

  async listReservations(
    db: DbOrTx,
    programId: string,
  ): Promise<Reservation[]> {
    return db
      .select()
      .from(reservations)
      .where(eq(reservations.programId, programId))
      .orderBy(asc(reservations.invoiceId));
  }

  async insertReservation(
    tx: DbOrTx,
    values: NewReservation,
  ): Promise<Reservation> {
    const [row] = await tx.insert(reservations).values(values).returning();
    return row!;
  }

  async saveLocalChange(
    tx: DbOrTx,
    id: string,
    values: ReleasedAmounts,
  ): Promise<Reservation> {
    const [row] = await tx
      .update(reservations)
      .set({
        ...values,
        lastLocalChangeAt: WALL_CLOCK_NOW,
        updatedAt: WALL_CLOCK_NOW,
      })
      .where(eq(reservations.id, id))
      .returning();
    return row!;
  }

  async saveTreasuryCorrection(
    tx: DbOrTx,
    id: string,
    values: TreasuryCorrection,
  ): Promise<Reservation> {
    const [row] = await tx
      .update(reservations)
      .set({ ...values, updatedAt: WALL_CLOCK_NOW })
      .where(eq(reservations.id, id))
      .returning();
    return row!;
  }

  async findRelease(
    db: DbOrTx,
    reservationId: string,
    releaseId: string,
  ): Promise<Release | undefined> {
    const [row] = await db
      .select()
      .from(releases)
      .where(
        and(
          eq(releases.reservationId, reservationId),
          eq(releases.releaseId, releaseId),
        ),
      );
    return row;
  }

  async listReleases(db: DbOrTx, reservationId: string): Promise<Release[]> {
    return db
      .select()
      .from(releases)
      .where(eq(releases.reservationId, reservationId))
      .orderBy(asc(releases.createdAt));
  }

  async insertRelease(tx: DbOrTx, values: NewRelease): Promise<Release> {
    const [row] = await tx.insert(releases).values(values).returning();
    return row!;
  }

  async insertMovement(tx: DbOrTx, movement: CapacityMovement): Promise<void> {
    await tx.insert(capacityMovements).values(movement);
  }

  async insertEvent(
    tx: DbOrTx,
    event: CapacityEvent,
    correlationId: string | undefined,
  ): Promise<void> {
    await tx.insert(outbox).values({
      topic: this.env.KAFKA_TOPIC_EVENTS,
      key: event.programId,
      payload: { ...event },
      correlationId: correlationId ?? null,
    });
  }
}
