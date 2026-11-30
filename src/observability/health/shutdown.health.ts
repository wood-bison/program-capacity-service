import { Injectable } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';
import { ShutdownService } from '../../common/lifecycle/shutdown.service.js';

@Injectable()
export class ShutdownHealthIndicator {
  constructor(
    private readonly indicators: HealthIndicatorService,
    private readonly shutdown: ShutdownService,
  ) {}

  check(key = 'lifecycle') {
    const indicator = this.indicators.check(key);
    return this.shutdown.isShuttingDown
      ? indicator.down({ state: 'shutting_down' })
      : indicator.up({ state: 'running' });
  }
}
