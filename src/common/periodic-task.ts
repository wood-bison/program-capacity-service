import { withTimeout } from './async.js';

export interface PeriodicTaskOptions {
  intervalMs: number;
  runOnce: () => Promise<void>;
  onError: (error: unknown) => void;
}

export class PeriodicTask {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;
  private stopped = false;

  constructor(private readonly options: PeriodicTaskOptions) {}

  get isStopped(): boolean {
    return this.stopped;
  }

  start({ runNow }: { runNow: boolean }): void {
    this.timer = setInterval(() => this.trigger(), this.options.intervalMs);
    this.timer.unref();
    if (runNow) this.trigger();
  }

  async stop(maxWaitMs: number): Promise<{ finishedInTime: boolean }> {
    this.stopped = true;
    clearInterval(this.timer);
    const finishedInTime = await withTimeout(
      Promise.resolve(this.running),
      maxWaitMs,
    ).then(
      () => true,
      () => false,
    );
    return { finishedInTime };
  }

  private trigger(): void {
    if (this.stopped) return;
    this.running ??= this.options
      .runOnce()
      .catch(this.options.onError)
      .finally(() => (this.running = undefined));
  }
}
