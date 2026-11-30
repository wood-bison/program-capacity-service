import { isTemporaryDatabaseError } from '../../common/errors/database.errors.js';
import { DomainError } from '../../common/errors/domain-error.js';

export function outcomeOf(error: unknown): string {
  if (error instanceof DomainError) return error.code;
  return isTemporaryDatabaseError(error) ? 'SERVICE_UNAVAILABLE' : 'ERROR';
}

export function outcomeOfResult(result: { created: boolean }): string {
  return result.created ? 'created' : 'repeat';
}
