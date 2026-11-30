import { Controller, Get, HttpStatus } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import {
  ApiCommonErrors,
  ApiErrorResponse,
} from '../../common/openapi/api-error-response.decorator.js';
import { CapacityQueryService } from '../application/capacity-query.service.js';
import {
  presentAvailability,
  type AvailabilityView,
} from './response.presenters.js';
import { ProgramIdParam } from './route-params.js';

@ApiTags('Programs')
@ApiParam({ name: 'programId', example: 'prg-usd-1' })
@ApiCommonErrors()
@Controller({ path: 'programs/:programId', version: '1' })
export class ProgramsController {
  constructor(private readonly queries: CapacityQueryService) {}

  @Get('availability')
  @ApiOperation({
    summary: 'Get the current capacity of a program',
    description:
      'Read straight from the database (no cache). available = limit - reserved and can be negative when ' +
      'the treasury lowers the limit below what is reserved; overLimit is then true and new reservations fail.',
  })
  @ApiOkResponse({ description: 'Availability in the program currency' })
  @ApiErrorResponse(HttpStatus.NOT_FOUND, 'PROGRAM_NOT_FOUND')
  @ApiErrorResponse(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION_FAILED')
  async getAvailability(
    @ProgramIdParam() programId: string,
  ): Promise<AvailabilityView> {
    return presentAvailability(await this.queries.getProgram(programId));
  }
}
