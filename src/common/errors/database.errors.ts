const MAX_CAUSE_DEPTH = 4;

const SQLSTATE = {
  serializationFailure: '40001',
  deadlockDetected: '40P01',
  lockNotAvailable: '55P03',
  connectionExceptionClass: '08',
} as const;

const CONNECTION_CODES = new Set<string>([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'ETIMEDOUT',
  'EAI_AGAIN',
  '57P01',
  '57P02',
  '57P03',
]);

const CONNECTION_MESSAGE =
  /Connection terminated|timeout exceeded when trying to connect|Client has encountered a connection error/i;

export function isRetryableTransactionError(error: unknown): boolean {
  const code = errorCodeOf(error);
  return (
    code === SQLSTATE.deadlockDetected || code === SQLSTATE.serializationFailure
  );
}

export function isTemporaryDatabaseError(error: unknown): boolean {
  return (
    isDatabaseUnavailable(error) ||
    isRetryableTransactionError(error) ||
    errorCodeOf(error) === SQLSTATE.lockNotAvailable
  );
}

function isDatabaseUnavailable(error: unknown): boolean {
  const code = errorCodeOf(error);
  if (
    code !== undefined &&
    (CONNECTION_CODES.has(code) ||
      code.startsWith(SQLSTATE.connectionExceptionClass))
  ) {
    return true;
  }
  return causesOf(error).some(
    (cause) => cause instanceof Error && CONNECTION_MESSAGE.test(cause.message),
  );
}

function errorCodeOf(error: unknown): string | undefined {
  for (const cause of causesOf(error)) {
    if (hasProperty(cause, 'code') && typeof cause.code === 'string') {
      return cause.code;
    }
  }
  return undefined;
}

function causesOf(error: unknown): unknown[] {
  const causes: unknown[] = [];
  let current = error;
  while (current != null && causes.length < MAX_CAUSE_DEPTH) {
    causes.push(current);
    current = hasProperty(current, 'cause') ? current.cause : undefined;
  }
  return causes;
}

function hasProperty<Key extends string>(
  value: unknown,
  key: Key,
): value is Record<Key, unknown> {
  return typeof value === 'object' && value !== null && key in value;
}
