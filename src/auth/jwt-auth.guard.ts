import {
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { Request } from 'express';
import { extractBearerToken } from './authorization-header.js';
import { TokenVerifier } from './token-verifier.service.js';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly verifier: TokenVerifier) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const request = context.switchToHttp().getRequest<Request>();
    const token = extractBearerToken(request.headers.authorization);
    const isAuthenticated =
      token !== undefined && (await this.verifier.isValid(token));
    if (!isAuthenticated) {
      throw new UnauthorizedException('A valid bearer token is required');
    }
    return true;
  }
}
