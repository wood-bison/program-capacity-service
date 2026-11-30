import type { Request, Response } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestEnv } from '../../../test/support/config.js';
import type { Env } from '../../config/env.schema.js';
import { ShutdownService } from './shutdown.service.js';

function createShutdownService(values: Partial<Env> = {}): ShutdownService {
  return new ShutdownService(
    createTestEnv({
      SHUTDOWN_TIMEOUT_MS: 1000,
      SHUTDOWN_DRAIN_MS: 0,
      ...values,
    }),
  );
}

function runConnectionCloseMiddleware(shutdownService: ShutdownService) {
  const setHeader = vi.fn();
  const next = vi.fn();
  shutdownService.connectionCloseMiddleware(
    {} as Request,
    { setHeader } as unknown as Response,
    next,
  );
  return { setHeader, next };
}

describe('ShutdownService', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('keeps connections open while running', () => {
    const shutdownService = createShutdownService();
    const { setHeader, next } = runConnectionCloseMiddleware(shutdownService);
    expect(shutdownService.isShuttingDown).toBe(false);
    expect(setHeader).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalled();
  });

  it('marks shutdown and closes keep-alive connections', () => {
    const shutdownService = createShutdownService();
    shutdownService.onModuleDestroy();
    const { setHeader, next } = runConnectionCloseMiddleware(shutdownService);
    expect(shutdownService.isShuttingDown).toBe(true);
    expect(setHeader).toHaveBeenCalledWith('Connection', 'close');
    expect(next).toHaveBeenCalled();
  });

  it('forces exit when shutdown takes longer than the timeout', () => {
    vi.useFakeTimers();
    const exit = vi
      .spyOn(process, 'exit')
      .mockImplementation(() => undefined as never);
    createShutdownService({ SHUTDOWN_TIMEOUT_MS: 500 }).onModuleDestroy();
    vi.advanceTimersByTime(499);
    expect(exit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2);
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('waits for the drain period before shutdown continues', async () => {
    vi.useFakeTimers();
    const shutdownService = createShutdownService({ SHUTDOWN_DRAIN_MS: 300 });
    let isDrained = false;
    void shutdownService
      .beforeApplicationShutdown('SIGTERM')
      .then(() => (isDrained = true));
    await vi.advanceTimersByTimeAsync(299);
    expect(isDrained).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(isDrained).toBe(true);
  });
});
