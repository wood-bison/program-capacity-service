import { stdTimeFunctions, type LoggerOptions } from 'pino';
import { SERVICE_NAME } from '../../config/defaults.js';

export function basePinoOptions(level: string) {
  return {
    level,
    base: { service: SERVICE_NAME },
    messageKey: 'msg',
    timestamp: stdTimeFunctions.isoTime,
    formatters: { level: (label: string) => ({ level: label }) },
  } satisfies LoggerOptions;
}
