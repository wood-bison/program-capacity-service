import {
  Injectable,
  Logger,
  type BeforeApplicationShutdown,
  type OnApplicationShutdown,
  type OnModuleDestroy,
} from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { shutdownTracing } from '../../observability/tracing.js';
import { delay } from '../async.js';
import type { Env } from '../../config/env.schema.js';
import { errorMessage } from '../errors/error-message.js';
import { InjectEnv } from '../../config/env.token.js';

@Injectable()
export class ShutdownService
  implements OnModuleDestroy, BeforeApplicationShutdown, OnApplicationShutdown
{
  private readonly logger = new Logger(ShutdownService.name);
  private shuttingDown = false;
  private startedAt = 0;
  private hardExitTimer: NodeJS.Timeout | undefined;

  constructor(@InjectEnv() private readonly env: Env) {}

  get isShuttingDown(): boolean {
    return this.shuttingDown;
  }

  readonly connectionCloseMiddleware = (
    _req: Request,
    res: Response,
    next: NextFunction,
  ): void => {
    if (this.shuttingDown) {
      res.setHeader('Connection', 'close');
    }
    next();
  };

  onModuleDestroy(): void {
    if (this.shuttingDown) return;
    this.shuttingDown = true;
    this.startedAt = Date.now();
    const timeoutMs = this.env.SHUTDOWN_TIMEOUT_MS;
    this.logger.log({ timeoutMs }, 'shutdown started');

    this.hardExitTimer = setTimeout(() => {
      this.logger.fatal({ timeoutMs }, 'shutdown timed out, forcing exit');
      process.exit(1);
    }, timeoutMs).unref();
  }

  async beforeApplicationShutdown(signal?: string): Promise<void> {
    const drainMs = this.env.SHUTDOWN_DRAIN_MS;
    this.logger.log({ signal, drainMs }, 'draining');
    if (drainMs > 0) await delay(drainMs);
  }

  async onApplicationShutdown(signal?: string): Promise<void> {
    await shutdownTracing().catch((error: unknown) =>
      this.logger.warn({ err: errorMessage(error) }, 'tracing flush failed'),
    );
    clearTimeout(this.hardExitTimer);
    this.logger.log(
      { signal, durationMs: Date.now() - this.startedAt },
      'shutdown complete',
    );
  }
}
