import './observability/tracing.js';
import 'reflect-metadata';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createFatalLogger } from './common/lifecycle/fatal-logger.js';
import { installProcessHandlers } from './common/lifecycle/process-handlers.js';
import { DEFAULT_SHUTDOWN_TIMEOUT_MS } from './config/defaults.js';
import type { Env } from './config/env.schema.js';
import { ENV } from './config/env.token.js';

const fatalLogger = createFatalLogger();
let app: NestExpressApplication | undefined;

installProcessHandlers({
  logger: fatalLogger,
  getApp: () => app,
  closeTimeoutMs:
    Number(process.env.SHUTDOWN_TIMEOUT_MS) || DEFAULT_SHUTDOWN_TIMEOUT_MS,
});

async function bootstrap(): Promise<void> {
  const [{ NestFactory }, { Logger }, { AppModule }, { configureHttp }] =
    await Promise.all([
      import('@nestjs/core'),
      import('nestjs-pino'),
      import('./app.module.js'),
      import('./app.setup.js'),
    ]);

  app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    abortOnError: false,
  });
  app.useLogger(app.get(Logger));
  app.enableShutdownHooks();

  configureHttp(app);

  await app.listen(app.get<Env>(ENV).PORT);
}

bootstrap().catch((error: unknown) => {
  fatalLogger.fatal({ err: error }, 'startup failed');
  process.exit(1);
});
