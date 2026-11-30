import { DomainError } from '../../src/common/errors/domain-error.js';

export function catchError(action: () => unknown): unknown {
  try {
    action();
  } catch (error) {
    return error;
  }
  return undefined;
}

export function domainErrorCodeOf(action: () => unknown): string | undefined {
  const error = catchError(action);
  if (error === undefined) return undefined;
  return error instanceof DomainError ? error.code : 'NOT_DOMAIN_ERROR';
}
