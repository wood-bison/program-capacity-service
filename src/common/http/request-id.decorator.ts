import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { requestIdOf, type RequestWithId } from '../logging/request-id.js';

export const RequestId = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string | undefined =>
    requestIdOf(context.switchToHttp().getRequest<RequestWithId>()),
);
