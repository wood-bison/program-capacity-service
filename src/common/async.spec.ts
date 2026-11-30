import { describe, expect, it } from 'vitest';
import { delay, withTimeout } from './async.js';

describe('delay', () => {
  it('waits for the given time', async () => {
    const startedAt = Date.now();
    await delay(30);
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(25);
  });

  it('resolves at once when the signal aborts', async () => {
    const controller = new AbortController();
    const waiting = delay(60_000, { signal: controller.signal });
    controller.abort();
    await expect(waiting).resolves.toBeUndefined();
  });
});

describe('withTimeout', () => {
  it('returns the result of work that finishes in time', async () => {
    await expect(withTimeout(Promise.resolve(7), 100)).resolves.toBe(7);
  });

  it('rejects with the message when work takes too long', async () => {
    const never = new Promise<never>(() => undefined);
    await expect(withTimeout(never, 20, 'too slow')).rejects.toThrow(
      'too slow',
    );
  });
});
