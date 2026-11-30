import { Writable } from 'node:stream';
import { pino } from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installProcessHandlers } from './process-handlers.js';

type Listener = (error: unknown) => void;

function installWithCapturedListeners(
  app?: { close: () => Promise<void> },
  closeTimeoutMs = 1000,
) {
  const lines: Record<string, unknown>[] = [];
  const sink = new Writable({
    write(chunk: Buffer, _encoding, done) {
      lines.push(JSON.parse(chunk.toString()) as Record<string, unknown>);
      done();
    },
  });
  const listeners = new Map<string | symbol, Listener>();
  vi.spyOn(process, 'on').mockImplementation(((
    event: string | symbol,
    listener: Listener,
  ) => {
    listeners.set(event, listener);
    return process;
  }) as typeof process.on);
  const exit = vi
    .spyOn(process, 'exit')
    .mockImplementation(() => undefined as never);
  installProcessHandlers({
    logger: pino({ messageKey: 'msg' }, sink),
    getApp: () => app,
    closeTimeoutMs,
  });
  const emit = (event: string, error: unknown) => listeners.get(event)!(error);
  return { emit, exit, lines };
}

describe('installProcessHandlers', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('exits 1 at once when the app is not created yet', () => {
    const { emit, exit, lines } = installWithCapturedListeners(undefined);
    emit('uncaughtException', new Error('boom'));
    expect(exit).toHaveBeenCalledWith(1);
    expect(lines[0]).toMatchObject({ level: 60, kind: 'uncaughtException' });
  });

  it('closes the app gracefully, then exits 1', async () => {
    const close = vi.fn().mockResolvedValue(undefined);
    const { emit, exit } = installWithCapturedListeners({ close });
    emit('unhandledRejection', new Error('lost promise'));
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1));
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('exits 1 when graceful close hangs past the timeout', async () => {
    vi.useFakeTimers();
    const close = vi.fn(() => new Promise<void>(() => undefined));
    const { emit, exit, lines } = installWithCapturedListeners({ close }, 500);
    emit('uncaughtException', new Error('boom'));
    await vi.advanceTimersByTimeAsync(600);
    expect(exit).toHaveBeenCalledWith(1);
    expect(lines.some((line) => String(line.msg).includes('timed out'))).toBe(
      true,
    );
  });

  it('exits at once on a second fatal error during shutdown', () => {
    const close = vi.fn(() => new Promise<void>(() => undefined));
    const { emit, exit } = installWithCapturedListeners({ close });
    emit('uncaughtException', new Error('first'));
    expect(exit).not.toHaveBeenCalled();
    emit('unhandledRejection', new Error('second'));
    expect(exit).toHaveBeenCalledWith(1);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
