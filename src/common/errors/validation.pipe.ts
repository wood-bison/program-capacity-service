import { StandardSchemaValidationPipe } from '@nestjs/common';
import { DomainError } from './domain-error.js';

export function createValidationPipe(): StandardSchemaValidationPipe {
  return new StandardSchemaValidationPipe({
    exceptionFactory: (issues) =>
      new DomainError(
        'VALIDATION_FAILED',
        'validation',
        'Request validation failed',
        {
          issues: issues.map((issue) => ({
            path: (issue.path ?? [])
              .map((segment) =>
                String(typeof segment === 'object' ? segment.key : segment),
              )
              .join('.'),
            message: issue.message,
          })),
        },
      ),
  });
}
