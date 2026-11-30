import { JwtService } from '@nestjs/jwt';

export interface IssueTokenOptions {
  secret: string;
  issuer: string;
  audience: string;
  subject: string;
  ttlSeconds: number;
}

export function issueToken(options: IssueTokenOptions): string {
  return new JwtService().sign(
    {},
    {
      secret: options.secret,
      algorithm: 'HS256',
      issuer: options.issuer,
      audience: options.audience,
      subject: options.subject,
      expiresIn: options.ttlSeconds,
    },
  );
}
