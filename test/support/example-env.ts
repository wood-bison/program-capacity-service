import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const PROJECT_ROOT = resolve(import.meta.dirname, '../..');

export function loadExampleEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  const lines = readFileSync(resolve(PROJECT_ROOT, '.env.example'), 'utf8');
  for (const line of lines.split('\n')) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match) env[match[1]!] = match[2]!;
  }
  return env;
}
