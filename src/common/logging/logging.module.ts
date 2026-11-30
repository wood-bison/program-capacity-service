import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { pino } from 'pino';
import type { Env } from '../../config/env.schema.js';
import { ENV } from '../../config/env.token.js';
import { buildPinoHttpOptions } from './pino-http.options.js';

@Module({
  imports: [
    LoggerModule.forRootAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({
        pinoHttp: [
          buildPinoHttpOptions({
            LOG_LEVEL: env.LOG_LEVEL,
            NODE_ENV: env.NODE_ENV,
          }),
          pino.destination({ dest: 1, sync: true }),
        ],
      }),
    }),
  ],
})
export class LoggingModule {}
