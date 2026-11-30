import {
  ConsoleLogger,
  type INestApplication,
  type Type,
} from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import { inject } from 'vitest';
import {
  DeadLetterPublisher,
  type DeadLetter,
} from '../../src/messaging/kafka/dead-letter.publisher.js';
import { loadExampleEnv } from './example-env.js';

export interface TestAppOptions {
  env?: Record<string, string>;
  imports?: Type[];
  configure?: (builder: TestingModuleBuilder) => TestingModuleBuilder;
}

export async function createTestApp({
  env = {},
  imports = [],
  configure = (builder) => builder,
}: TestAppOptions = {}): Promise<INestApplication> {
  Object.assign(
    process.env,
    loadExampleEnv(),
    {
      NODE_ENV: 'test',
      LOG_LEVEL: 'fatal',
      DATABASE_URL: inject('databaseUrl'),
      SEED_DEMO_DATA: 'true',
      KAFKA_ENABLED: 'false',
    },
    env,
  );
  const { AppModule } = await import('../../src/app.module.js');
  const { configureHttp } = await import('../../src/app.setup.js');
  const moduleRef = await configure(
    Test.createTestingModule({ imports: [AppModule, ...imports] }).setLogger(
      new ConsoleLogger({ logLevels: [] }),
    ),
  ).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  configureHttp(app);
  await app.init();
  return app;
}

export async function createTestAppCapturingDeadLetters(): Promise<{
  app: INestApplication;
  deadLetters: DeadLetter[];
}> {
  const deadLetters: DeadLetter[] = [];
  const app = await createTestApp({
    configure: (builder) =>
      builder.overrideProvider(DeadLetterPublisher).useValue({
        publish: async (deadLetter: DeadLetter) => {
          deadLetters.push(deadLetter);
        },
      }),
  });
  return { app, deadLetters };
}
