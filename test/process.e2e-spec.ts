import type { Pool } from 'pg';
import { describe, expect, inject, it } from 'vitest';
import { authHeader } from './support/auth.js';
import { openTestDb } from './support/db.js';
import { loadExampleEnv } from './support/example-env.js';
import {
  runService,
  type LogLine,
  type RunningService,
} from './support/run-service.js';

const messageOf = (line: LogLine): string =>
  typeof line.msg === 'string' ? line.msg : '';

function buildServiceEnv(
  port: number,
  overrides: Record<string, string> = {},
): Record<string, string> {
  return {
    ...loadExampleEnv(),
    DATABASE_URL: inject('databaseUrl'),
    KAFKA_BROKERS: '127.0.0.1:1',
    PORT: String(port),
    ...overrides,
  };
}

function waitUntilStarted(service: RunningService): Promise<void> {
  return service.waitForLog(
    (line) => messageOf(line) === 'Nest application successfully started',
  );
}

function indexesOf(service: RunningService, messages: string[]): number[] {
  return messages.map((message) =>
    service.lines.findIndex((line) => messageOf(line) === message),
  );
}

async function waitForLockWaiter(pool: Pool): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const { rows } = await pool.query<{ waiting: number }>(
      "select count(*)::int as waiting from pg_stat_activity where wait_event_type = 'Lock'",
    );
    if ((rows[0]?.waiting ?? 0) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('the request never waited for the program lock');
}

describe('process lifecycle (real process)', () => {
  it('logs a fatal JSON line and exits 1 when configuration is invalid', async () => {
    const service = runService({ NODE_ENV: 'test' });
    const { code } = await service.exited;

    expect(code).toBe(1);
    const fatal = service.lines.find((line) => line.level === 'fatal');
    expect(fatal).toBeDefined();
    expect(messageOf(fatal!)).toBe('startup failed');
    expect(JSON.stringify(fatal)).toContain('DATABASE_URL');
  });

  it('shuts down gracefully on SIGTERM, in hook order', async () => {
    const service = runService(
      buildServiceEnv(3911, { SHUTDOWN_DRAIN_MS: '0' }),
    );
    await waitUntilStarted(service);

    const startedAt = Date.now();
    service.child.kill('SIGTERM');
    const { signal } = await service.exited;

    expect(signal).toBe('SIGTERM');
    expect(Date.now() - startedAt).toBeLessThan(5_000);
    const shutdownIndexes = indexesOf(service, [
      'shutdown started',
      'draining',
      'database pool closed',
      'shutdown complete',
    ]);
    expect(shutdownIndexes.every((index) => index >= 0)).toBe(true);
    expect([...shutdownIndexes].sort((a, b) => a - b)).toEqual(shutdownIndexes);
    expect(service.lines.some((line) => line.level === 'fatal')).toBe(false);
  });

  it('finishes an in-flight request before it exits on SIGTERM', async () => {
    const port = 3913;
    const service = runService(buildServiceEnv(port));
    await waitUntilStarted(service);
    const testDb = openTestDb();
    const lockHolder = await testDb.pool.connect();
    try {
      await lockHolder.query('begin');
      await lockHolder.query(
        "select id from programs where id = 'prg-eur-1' for update",
      );
      const response = fetch(
        `http://127.0.0.1:${port}/v1/programs/prg-eur-1/reservations`,
        {
          method: 'POST',
          headers: { ...authHeader(), 'content-type': 'application/json' },
          body: JSON.stringify({
            invoiceId: `inv-sigterm-${Date.now()}`,
            amount: '10.00',
            currency: 'EUR',
          }),
        },
      );
      await waitForLockWaiter(testDb.pool);

      service.child.kill('SIGTERM');
      await service.waitForLog(
        (line) => messageOf(line) === 'shutdown started',
      );
      await lockHolder.query('commit');

      expect((await response).status).toBe(201);
      expect((await service.exited).signal).toBe('SIGTERM');
    } finally {
      lockHolder.release();
      await testDb.close();
    }
  });

  it.each([
    { kind: 'unhandledRejection', error: 'test: lost promise' },
    { kind: 'uncaughtException', error: 'test: thrown error' },
  ])(
    'logs fatal, closes gracefully and exits 1 on $kind',
    async ({ kind, error }) => {
      const service = runService(
        buildServiceEnv(3912, { FATAL_AFTER_MS: '4000', FATAL_KIND: kind }),
        ['--import', './test/support/fatal-preload.mjs'],
      );
      await waitUntilStarted(service);
      const { code } = await service.exited;

      expect(code).toBe(1);
      const fatal = service.lines.find((line) => line.level === 'fatal');
      expect(fatal).toMatchObject({ kind });
      expect(JSON.stringify(fatal)).toContain(error);
      const shutdownIndexes = indexesOf(service, [
        'shutdown started',
        'database pool closed',
        'shutdown complete',
      ]);
      const fatalIndex = service.lines.indexOf(fatal!);
      expect(shutdownIndexes.every((index) => index > fatalIndex)).toBe(true);
    },
  );
});
