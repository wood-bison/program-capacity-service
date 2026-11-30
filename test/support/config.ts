import { validateEnv, type Env } from '../../src/config/env.schema.js';
import { loadExampleEnv } from './example-env.js';

export function createTestEnv(overrides: Partial<Env> = {}): Env {
  return { ...validateEnv(loadExampleEnv()), ...overrides };
}
