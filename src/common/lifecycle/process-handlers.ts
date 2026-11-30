import type { Logger } from 'pino';
import { withTimeout } from '../async.js';
import { errorMessage } from '../errors/error-message.js';

export interface ClosableApp {
  close(): Promise<void>;
}

export interface ProcessHandlerOptions {
  logger: Logger;
  getApp: () => ClosableApp | undefined;
  closeTimeoutMs: number;
}

export function installProcessHandlers(options: ProcessHandlerOptions): void {
  let isHandlingFatalError = false;

  const handleFatalError = (kind: string, error: unknown): void => {
    options.logger.fatal({ err: error, kind }, 'fatal process error');
    if (isHandlingFatalError) {
      options.logger.fatal(
        { kind },
        'second fatal error during shutdown, exiting',
      );
      process.exit(1);
      return;
    }
    isHandlingFatalError = true;

    const app = options.getApp();
    if (app === undefined) {
      process.exit(1);
      return;
    }

    void withTimeout(
      app.close(),
      options.closeTimeoutMs,
      'graceful close timed out after fatal error',
    )
      .catch((closeError: unknown) =>
        options.logger.fatal(
          { err: closeError },
          `graceful close failed: ${errorMessage(closeError)}`,
        ),
      )
      .finally(() => process.exit(1));
  };

  process.on('unhandledRejection', (reason) =>
    handleFatalError('unhandledRejection', reason),
  );
  process.on('uncaughtException', (error) =>
    handleFatalError('uncaughtException', error),
  );
}
