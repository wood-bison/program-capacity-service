import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { z } from 'zod';

const claimsSchema = z.object({
  sub: z.string().min(1),
  exp: z.number(),
});

@Injectable()
export class TokenVerifier {
  constructor(private readonly jwt: JwtService) {}

  async isValid(token: string): Promise<boolean> {
    const claims: unknown = await this.jwt
      .verifyAsync(token)
      .catch(() => undefined);
    return claimsSchema.safeParse(claims).success;
  }
}
