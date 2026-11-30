import {
  applyDecorators,
  HttpStatus,
  Injectable,
  UseInterceptors,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import type { Response } from 'express';
import { map, type Observable } from 'rxjs';

export interface IdempotentResult<Body> {
  created: boolean;
  body: Body;
}

@Injectable()
export class IdempotentStatusInterceptor<Body> implements NestInterceptor<
  IdempotentResult<Body>,
  Body
> {
  intercept(
    context: ExecutionContext,
    next: CallHandler<IdempotentResult<Body>>,
  ): Observable<Body> {
    const response = context.switchToHttp().getResponse<Response>();
    return next.handle().pipe(
      map(({ created, body }) => {
        response.status(created ? HttpStatus.CREATED : HttpStatus.OK);
        return body;
      }),
    );
  }
}

export function IdempotentCreate(createdDescription: string) {
  return applyDecorators(
    UseInterceptors(IdempotentStatusInterceptor),
    ApiCreatedResponse({ description: createdDescription }),
    ApiOkResponse({ description: 'Repeat of an earlier identical request' }),
  );
}
