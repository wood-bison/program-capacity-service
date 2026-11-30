import { Injectable, Logger } from '@nestjs/common';
import { Money } from '../../common/money/money.js';
import type { Env } from '../../config/env.schema.js';
import { InjectEnv } from '../../config/env.token.js';
import type { Transaction } from '../../database/database.tokens.js';
import { MetricsService } from '../../observability/metrics/metrics.service.js';
import type { Program } from '../domain/models.js';
import {
  planReconciliation,
  type ReconciliationAction,
  type SnapshotReservation,
} from '../domain/reconciliation.js';
import { remainingInvoiceOf } from '../domain/release-math.js';
import type { ReservationStatus } from '../domain/models.js';
import { CapacityRepository } from '../infrastructure/capacity.repository.js';
import { CapacityEvents } from './capacity-events.js';
import {
  ProgramStateService,
  type ProgramStateCommand,
} from './program-state.service.js';

const DISCREPANCY_LOG_SAMPLE_SIZE = 20;
const RECONCILIATION_RELEASE_PREFIX = 'reconciliation:';

export interface ReconciliationCommand extends ProgramStateCommand {
  asOf: string;
  reservations: {
    invoiceId: string;
    status: ReservationStatus;
    remainingAmount: string;
  }[];
}

type PlannedAction = ReconciliationAction;
type Adjustment = Extract<PlannedAction, { kind: 'adjust' }>;
type SnapshotRelease = Extract<PlannedAction, { kind: 'release' }>;
type Discrepancy = Extract<PlannedAction, { kind: 'discrepancy' }>;

@Injectable()
export class ReconciliationService {
  private readonly logger = new Logger(ReconciliationService.name);

  constructor(
    private readonly repo: CapacityRepository,
    private readonly programState: ProgramStateService,
    @InjectEnv() private readonly env: Env,
    private readonly metrics: MetricsService,
  ) {}

  async reconcile(
    tx: Transaction,
    command: ReconciliationCommand,
  ): Promise<void> {
    const asOf = await this.snapshotTime(tx, command);
    const update = await this.programState.lockOrCreateIfNewer(tx, command);
    if (update === undefined) return;

    const actions = await this.planActions(tx, update.program, command, asOf);
    for (const action of actions) {
      await this.applyAction(tx, action, update.program, command.messageId);
    }
    await this.programState.applyState(tx, update, command, asOf);
    const reconciled = await this.repo.recalculateReserved(
      tx,
      update.program.id,
    );
    this.reportOutcome(actions, reconciled, command);
  }

  private async snapshotTime(
    tx: Transaction,
    command: ReconciliationCommand,
  ): Promise<Date> {
    const reported = new Date(command.asOf);
    const now = await this.repo.databaseNow(tx);
    if (reported <= now) return reported;
    this.logger.warn(
      { programId: command.programId, asOf: command.asOf },
      'future reconciliation asOf capped to now',
    );
    return now;
  }

  private async planActions(
    tx: Transaction,
    program: Program,
    command: ReconciliationCommand,
    asOf: Date,
  ): Promise<PlannedAction[]> {
    const local = await this.repo.listReservations(tx, program.id);
    return planReconciliation(
      local,
      command.reservations.map((item) => toSnapshotReservation(item, program)),
      asOf,
      this.env.RECONCILE_GRACE_SECONDS,
    );
  }

  private async applyAction(
    tx: Transaction,
    action: PlannedAction,
    program: Program,
    messageId: string,
  ): Promise<void> {
    if (action.kind === 'adjust') {
      await this.adjust(tx, action, program, messageId);
    } else if (action.kind === 'release') {
      await this.release(tx, action, program, messageId);
    }
  }

  private async adjust(
    tx: Transaction,
    { reservation: row, deltaMinor }: Adjustment,
    program: Program,
    messageId: string,
  ): Promise<void> {
    const corrected = await this.repo.saveTreasuryCorrection(tx, row.id, {
      adjustmentMinor: row.adjustmentMinor + deltaMinor,
    });
    await this.repo.insertMovement(tx, {
      programId: program.id,
      reservationId: row.id,
      type: 'RECONCILIATION_ADJUSTMENT',
      deltaReservedMinor: deltaMinor,
      source: 'KAFKA',
      ref: messageId,
    });
    await this.repo.insertEvent(
      tx,
      CapacityEvents.reservationAdjusted(
        corrected,
        deltaMinor,
        program.currency,
      ),
      messageId,
    );
  }

  private async release(
    tx: Transaction,
    { reservation: row, remainingMinor }: SnapshotRelease,
    program: Program,
    messageId: string,
  ): Promise<void> {
    const closed = await this.repo.saveTreasuryCorrection(tx, row.id, {
      status: 'RELEASED',
      closeReason: 'RECONCILED',
      releasedProgramMinor: row.releasedProgramMinor + remainingMinor,
      releasedInvoiceMinor: row.invoiceAmountMinor,
    });
    const release = await this.repo.insertRelease(tx, {
      reservationId: row.id,
      releaseId: RECONCILIATION_RELEASE_PREFIX + messageId,
      invoiceAmountMinor: remainingInvoiceOf(row),
      programAmountMinor: remainingMinor,
      requestedFull: true,
      source: 'KAFKA',
    });
    await this.repo.insertMovement(tx, {
      programId: program.id,
      reservationId: row.id,
      type: 'RECONCILIATION_RELEASE',
      deltaReservedMinor: -remainingMinor,
      source: 'KAFKA',
      ref: messageId,
    });
    await this.repo.insertEvent(
      tx,
      CapacityEvents.reservationReleased(
        closed,
        release,
        program.currency,
        'RECONCILIATION',
      ),
      messageId,
    );
  }

  private reportOutcome(
    actions: readonly PlannedAction[],
    program: Program,
    command: ReconciliationCommand,
  ): void {
    const discrepancies = actions.filter(
      (action): action is Discrepancy => action.kind === 'discrepancy',
    );
    for (const { reason } of discrepancies) {
      this.metrics.reconciliationDiscrepancies.inc({ reason });
    }
    const summary = {
      programId: program.id,
      version: command.version.toString(),
      asOf: command.asOf,
      reserved: Money.fromMinor(
        program.reservedMinor,
        program.currency,
      ).toString(),
      adjusted: countOfKind(actions, 'adjust'),
      released: countOfKind(actions, 'release'),
      keptLocal: countOfKind(actions, 'keep-local'),
      discrepancies: discrepancies.length,
    };
    if (discrepancies.length === 0) {
      this.logger.log(summary, 'reconciliation applied');
      return;
    }
    this.logger.warn(
      {
        ...summary,
        sample: discrepancies.slice(0, DISCREPANCY_LOG_SAMPLE_SIZE),
      },
      'reconciliation applied with discrepancies',
    );
  }
}

function toSnapshotReservation(
  item: ReconciliationCommand['reservations'][number],
  program: Program,
): SnapshotReservation {
  return {
    invoiceId: item.invoiceId,
    status: item.status,
    remainingMinor: Money.parse(item.remainingAmount, program.currency)
      .amountMinor,
  };
}

function countOfKind(
  actions: readonly PlannedAction[],
  kind: PlannedAction['kind'],
): number {
  return actions.filter((action) => action.kind === kind).length;
}
