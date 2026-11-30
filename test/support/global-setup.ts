import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import type { TestProject } from 'vitest/node';
import { startKafka, type StartedKafka } from './kafka-container.js';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
    kafkaBrokers: string[];
  }
}

let postgres: StartedPostgreSqlContainer | undefined;
let kafka: StartedKafka | undefined;

export async function setup(project: TestProject): Promise<void> {
  [postgres, kafka] = await Promise.all([
    new PostgreSqlContainer('postgres:18')
      .withDatabase('capacity')
      .withUsername('capacity')
      .withPassword('capacity')
      .start(),
    startKafka(),
  ]);
  project.provide('databaseUrl', postgres.getConnectionUri());
  project.provide('kafkaBrokers', kafka.brokers);
}

export async function teardown(): Promise<void> {
  await Promise.all([postgres?.stop(), kafka?.container.stop()]);
}
