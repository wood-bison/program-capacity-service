import { Body, Controller, Get, HttpStatus, Post } from '@nestjs/common';
import {
  ApiBody,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import {
  IdempotentCreate,
  type IdempotentResult,
} from '../../common/http/idempotent-create.js';
import { RequestId } from '../../common/http/request-id.decorator.js';
import {
  ApiCommonErrors,
  ApiErrorResponse,
} from '../../common/openapi/api-error-response.decorator.js';
import { openApiSchema } from '../../common/openapi/zod-openapi.js';
import { CapacityQueryService } from '../application/capacity-query.service.js';
import { ReleaseService } from '../application/release.service.js';
import { ReserveService } from '../application/reserve.service.js';
import {
  releaseBodySchema,
  reserveBodySchema,
  type ReleaseBody,
  type ReserveBody,
} from './request.schemas.js';
import {
  presentReleaseResult,
  presentReservationDetail,
  presentReserveResult,
  type ReleaseResponse,
  type ReservationDetailView,
  type ReserveResponse,
} from './response.presenters.js';
import { InvoiceIdParam, ProgramIdParam } from './route-params.js';

@ApiTags('Reservations')
@ApiParam({ name: 'programId', example: 'prg-usd-1' })
@ApiCommonErrors()
@Controller({ path: 'programs/:programId/reservations', version: '1' })
export class ReservationsController {
  constructor(
    private readonly reserveService: ReserveService,
    private readonly releaseService: ReleaseService,
    private readonly queries: CapacityQueryService,
  ) {}

  @Post()
  @ApiOperation({
    summary: 'Reserve capacity for an approved invoice',
    description:
      'Idempotent per (programId, invoiceId): repeating the same request returns 200 with the original reservation. ' +
      'The invoice amount is converted into the program currency with the current rate (rounded up) and the rate is stored.',
  })
  @ApiBody({ schema: openApiSchema(reserveBodySchema) })
  @IdempotentCreate('Reservation created')
  @ApiErrorResponse(HttpStatus.BAD_REQUEST, 'MALFORMED_JSON')
  @ApiErrorResponse(HttpStatus.NOT_FOUND, 'PROGRAM_NOT_FOUND')
  @ApiErrorResponse(
    HttpStatus.CONFLICT,
    'INSUFFICIENT_CAPACITY',
    'PROGRAM_NOT_ACTIVE',
    'IDEMPOTENCY_CONFLICT',
  )
  @ApiErrorResponse(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'VALIDATION_FAILED',
    'INVALID_AMOUNT',
    'AMOUNT_TOO_LARGE',
    'UNSUPPORTED_CURRENCY',
    'FX_RATE_NOT_FOUND',
    'FX_RATE_STALE',
  )
  async reserve(
    @ProgramIdParam() programId: string,
    @Body({ schema: reserveBodySchema }) body: ReserveBody,
    @RequestId() requestId: string | undefined,
  ): Promise<IdempotentResult<ReserveResponse>> {
    const result = await this.reserveService.reserve({
      programId,
      ...body,
      source: 'API',
      correlationId: requestId,
    });
    return { created: result.created, body: presentReserveResult(result) };
  }

  @Get(':invoiceId')
  @ApiOperation({ summary: 'Get a reservation with its releases' })
  @ApiParam({ name: 'invoiceId', example: 'inv-1001' })
  @ApiOkResponse({ description: 'The reservation with its releases' })
  @ApiErrorResponse(
    HttpStatus.NOT_FOUND,
    'PROGRAM_NOT_FOUND',
    'RESERVATION_NOT_FOUND',
  )
  @ApiErrorResponse(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION_FAILED')
  async getReservation(
    @ProgramIdParam() programId: string,
    @InvoiceIdParam() invoiceId: string,
  ): Promise<ReservationDetailView> {
    return presentReservationDetail(
      await this.queries.getReservation(programId, invoiceId),
    );
  }

  @Post(':invoiceId/releases')
  @ApiOperation({
    summary: 'Release capacity when an invoice is repaid',
    description:
      'Full or partial. Idempotent per releaseId. The amount is in the invoice currency; omit amount and currency to ' +
      'release everything still reserved. The returned program amount comes from the stored reservation: the currency ' +
      'is never converted again, so a reservation always ends at exactly zero.',
  })
  @ApiParam({ name: 'invoiceId', example: 'inv-1001' })
  @ApiBody({ schema: openApiSchema(releaseBodySchema) })
  @IdempotentCreate('Release applied')
  @ApiErrorResponse(HttpStatus.BAD_REQUEST, 'MALFORMED_JSON')
  @ApiErrorResponse(
    HttpStatus.NOT_FOUND,
    'PROGRAM_NOT_FOUND',
    'RESERVATION_NOT_FOUND',
  )
  @ApiErrorResponse(
    HttpStatus.CONFLICT,
    'RELEASE_EXCEEDS_RESERVED',
    'RESERVATION_ALREADY_RELEASED',
    'IDEMPOTENCY_CONFLICT',
  )
  @ApiErrorResponse(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'VALIDATION_FAILED',
    'INVALID_AMOUNT',
    'AMOUNT_TOO_LARGE',
    'CURRENCY_MISMATCH',
    'UNSUPPORTED_CURRENCY',
  )
  async releaseReservation(
    @ProgramIdParam() programId: string,
    @InvoiceIdParam() invoiceId: string,
    @Body({ schema: releaseBodySchema }) body: ReleaseBody,
    @RequestId() requestId: string | undefined,
  ): Promise<IdempotentResult<ReleaseResponse>> {
    const result = await this.releaseService.release({
      programId,
      invoiceId,
      ...body,
      source: 'API',
      correlationId: requestId,
    });
    return { created: result.created, body: presentReleaseResult(result) };
  }
}
