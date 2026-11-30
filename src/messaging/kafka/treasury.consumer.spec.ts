import { describe, expect, it, vi } from 'vitest';
import { waitWithHeartbeats } from './treasury.consumer.js';

describe('waitWithHeartbeats', () => {
  it('sends a heartbeat at least every interval while it waits', async () => {
    const heartbeat = vi.fn(async () => undefined);
    await waitWithHeartbeats(55, heartbeat, new AbortController().signal, 20);
    expect(heartbeat).toHaveBeenCalledTimes(3);
  });

  it('stops waiting as soon as shutdown starts', async () => {
    const shutdown = new AbortController();
    const heartbeat = vi.fn(async () => undefined);
    const waiting = waitWithHeartbeats(60_000, heartbeat, shutdown.signal, 20);
    shutdown.abort();
    await waiting;
    expect(heartbeat).not.toHaveBeenCalled();
  });
});
