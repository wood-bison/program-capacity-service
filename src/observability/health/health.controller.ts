import { Controller, Get, HttpStatus, VERSION_NEUTRAL } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { HealthCheck, HealthCheckService } from '@nestjs/terminus';
import { ApiErrorResponse } from '../../common/openapi/api-error-response.decorator.js';
import { DatabaseHealthIndicator } from './database.health.js';
import { ShutdownHealthIndicator } from './shutdown.health.js';

@ApiTags('Health')
@ApiErrorResponse(HttpStatus.UNAUTHORIZED, 'UNAUTHORIZED')
@Controller({ path: 'health', version: VERSION_NEUTRAL })
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly shutdown: ShutdownHealthIndicator,
    private readonly database: DatabaseHealthIndicator,
  ) {}

  @Get('live')
  @HealthCheck()
  @ApiOperation({
    summary: 'Check liveness',
    description:
      'The process runs and serves HTTP. Restart it when this fails.',
  })
  checkLiveness() {
    return this.health.check([]);
  }

  @Get('ready')
  @HealthCheck()
  @ApiOperation({
    summary: 'Check readiness',
    description:
      'The service can take traffic: the database answers and shutdown has not started. ' +
      'Kafka is not checked on purpose: the HTTP API works without it.',
  })
  checkReadiness() {
    return this.health.check([
      () => this.shutdown.check(),
      () => this.database.check(),
    ]);
  }
}
