import { describe, expect, it, vi } from 'vitest';
import { PeriodicTask } from './periodic-task.js';

describe('PeriodicTask', () => {
  it('never runs twice at the same time and reports errors', async () => {
    let release: () => void = () => undefined;
    const runOnce = vi.fn(
      () => new Promise<void>((resolve) => (release = resolve)),
    );
    const onError = vi.fn();
    const task = new PeriodicTask({ intervalMs: 5, runOnce, onError });

    task.start({ runNow: true });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(runOnce).toHaveBeenCalledTimes(1);

    release();
    const { finishedInTime } = await task.stop(100);
    expect(finishedInTime).toBe(true);
    expect(onError).not.toHaveBeenCalled();
  });

  it('stops waiting for a run that takes too long', async () => {
    const task = new PeriodicTask({
      intervalMs: 1_000,
      runOnce: () => new Promise<void>(() => undefined),
      onError: () => undefined,
    });
    task.start({ runNow: true });
    expect(await task.stop(20)).toEqual({ finishedInTime: false });
    expect(task.isStopped).toBe(true);
  });

  it('passes a failed run to onError', async () => {
    const onError = vi.fn();
    const task = new PeriodicTask({
      intervalMs: 1_000,
      runOnce: async () => {
        throw new Error('boom');
      },
      onError,
    });
    task.start({ runNow: true });
    await task.stop(100);
    expect(onError).toHaveBeenCalledWith(new Error('boom'));
  });
});
