import { Module } from '@nestjs/common';
import { FxRateRepository } from './fx-rate.repository.js';
import { FxService } from './fx.service.js';

@Module({
  providers: [FxRateRepository, FxService],
  exports: [FxService],
})
export class FxModule {}
