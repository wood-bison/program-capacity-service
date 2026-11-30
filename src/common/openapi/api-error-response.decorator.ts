import { applyDecorators, HttpStatus } from '@nestjs/common';
import { ApiProperty, ApiResponse } from '@nestjs/swagger';
import type { ErrorResponseBody } from '../errors/error-response.js';

const EXAMPLE_REQUEST_ID = '3f1c9a2e-6b1d-4f7e-9c35-0d8a1b2c3d4e';

export class ErrorResponse implements ErrorResponseBody {
  @ApiProperty({ example: 'PROGRAM_NOT_FOUND' })
  code: string;

  @ApiProperty({ example: 'Program prg-usd-1 not found' })
  message: string;

  @ApiProperty({ type: 'object', additionalProperties: true, example: {} })
  details: Record<string, unknown>;

  @ApiProperty({ type: String, required: false, example: EXAMPLE_REQUEST_ID })
  requestId: string | undefined;
}

export function ApiErrorResponse(status: number, ...codes: string[]) {
  return ApiResponse({
    status,
    description: codes.join(', '),
    type: ErrorResponse,
    examples: Object.fromEntries(
      codes.map((code) => [code, { summary: code, value: exampleBody(code) }]),
    ),
  });
}

export function ApiCommonErrors() {
  return applyDecorators(
    ApiErrorResponse(HttpStatus.UNAUTHORIZED, 'UNAUTHORIZED'),
    ApiErrorResponse(HttpStatus.SERVICE_UNAVAILABLE, 'SERVICE_UNAVAILABLE'),
  );
}

function exampleBody(code: string): ErrorResponseBody {
  return {
    code,
    message: sentenceOf(code),
    details: {},
    requestId: EXAMPLE_REQUEST_ID,
  };
}

function sentenceOf(code: string): string {
  const words = code.toLowerCase().replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
