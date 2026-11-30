import { pino, type Logger } from 'pino';
import { basePinoOptions } from '../logging/pino-base.options.js';

export function createFatalLogger(
  level = process.env.LOG_LEVEL ?? 'info',
): Logger {
  return pino(
    basePinoOptions(level),
    pino.destination({ dest: 1, sync: true }),
  );
}
