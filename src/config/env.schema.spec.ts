import { describe, expect, it } from 'vitest';
import { catchError } from '../../test/support/catch-error.js';
import { InvalidEnvironmentError, validateEnv } from './env.schema.js';

const requiredEnv = {
  DATABASE_URL: 'postgres://app:app@localhost:5432/capacity',
  KAFKA_BROKERS: 'localhost:9092, localhost:9093',
  JWT_SECRET: 'x'.repeat(32),
  SUPPORTED_CURRENCIES: 'USD,EUR,JPY',
};

describe('validateEnv', () => {
  it('applies defaults and parses lists', () => {
    const env = validateEnv(requiredEnv);
    expect(env.PORT).toBe(3000);
    expect(env.KAFKA_BROKERS).toEqual(['localhost:9092', 'localhost:9093']);
    expect(env.SUPPORTED_CURRENCIES).toEqual(['USD', 'EUR', 'JPY']);
    expect(env.FX_MAX_AGE_SECONDS).toBe(86_400);
  });

  it('coerces numeric strings', () => {
    expect(validateEnv({ ...requiredEnv, PORT: '8080' }).PORT).toBe(8080);
  });

  it('lists every problem at once', () => {
    const error = catchError(() =>
      validateEnv({ JWT_SECRET: 'short', SUPPORTED_CURRENCIES: 'usd' }),
    );
    expect(error).toBeInstanceOf(InvalidEnvironmentError);
    const issues = (error as InvalidEnvironmentError).issues.join('\n');
    expect(issues).toContain('DATABASE_URL');
    expect(issues).toContain('KAFKA_BROKERS');
    expect(issues).toContain('JWT_SECRET');
    expect(issues).toContain('SUPPORTED_CURRENCIES');
  });

  it('rejects a non-Postgres database URL', () => {
    expect(() =>
      validateEnv({ ...requiredEnv, DATABASE_URL: 'mysql://localhost/db' }),
    ).toThrow(InvalidEnvironmentError);
  });

  it('rejects a drain time not shorter than the shutdown timeout', () => {
    expect(() =>
      validateEnv({
        ...requiredEnv,
        SHUTDOWN_DRAIN_MS: '5000',
        SHUTDOWN_TIMEOUT_MS: '5000',
      }),
    ).toThrow('SHUTDOWN_DRAIN_MS: must be less than SHUTDOWN_TIMEOUT_MS');
  });

  it('reports the drain time together with other problems', () => {
    const error = catchError(() =>
      validateEnv({
        ...requiredEnv,
        DATABASE_URL: undefined,
        SHUTDOWN_DRAIN_MS: '5000',
        SHUTDOWN_TIMEOUT_MS: '5000',
      }),
    );
    expect(error).toBeInstanceOf(InvalidEnvironmentError);
    const issues = (error as InvalidEnvironmentError).issues.join('\n');
    expect(issues).toContain('DATABASE_URL');
    expect(issues).toContain(
      'SHUTDOWN_DRAIN_MS: must be less than SHUTDOWN_TIMEOUT_MS',
    );
  });
});
