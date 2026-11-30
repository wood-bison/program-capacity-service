import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import type { Env } from '../config/env.schema.js';
import { ENV } from '../config/env.token.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import { TokenVerifier } from './token-verifier.service.js';

const CLOCK_TOLERANCE_SECONDS = 5;

@Global()
@Module({
  imports: [
    JwtModule.registerAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({
        secret: env.JWT_SECRET,
        verifyOptions: {
          algorithms: ['HS256'],
          issuer: env.JWT_ISSUER,
          audience: env.JWT_AUDIENCE,
          clockTolerance: CLOCK_TOLERANCE_SECONDS,
        },
      }),
    }),
  ],
  providers: [TokenVerifier, { provide: APP_GUARD, useClass: JwtAuthGuard }],
  exports: [TokenVerifier],
})
export class AuthModule {}
