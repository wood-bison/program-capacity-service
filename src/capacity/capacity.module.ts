import { Module } from '@nestjs/common';
import { FxModule } from '../fx/fx.module.js';
import { ProgramsController } from './api/programs.controller.js';
import { ReservationsController } from './api/reservations.controller.js';
import { CapacityQueryService } from './application/capacity-query.service.js';
import { CurrencyPolicy } from './application/currency.policy.js';
import { ProgramStateService } from './application/program-state.service.js';
import { ReconciliationService } from './application/reconciliation.service.js';
import { ReleaseService } from './application/release.service.js';
import { ReserveService } from './application/reserve.service.js';
import { CapacityRepository } from './infrastructure/capacity.repository.js';

@Module({
  imports: [FxModule],
  controllers: [ProgramsController, ReservationsController],
  providers: [
    CapacityRepository,
    CurrencyPolicy,
    ReserveService,
    ReleaseService,
    CapacityQueryService,
    ProgramStateService,
    ReconciliationService,
  ],
  exports: [ReleaseService, ProgramStateService, ReconciliationService],
})
export class CapacityModule {}
