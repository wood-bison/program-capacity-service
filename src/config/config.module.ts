import { Global, Module } from '@nestjs/common';
import { ENV } from './env.token.js';
import { validateEnv } from './env.schema.js';

@Global()
@Module({
  providers: [{ provide: ENV, useFactory: () => validateEnv(process.env) }],
  exports: [ENV],
})
export class AppConfigModule {}
