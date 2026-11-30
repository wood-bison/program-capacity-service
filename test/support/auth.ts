import {
  issueToken,
  type IssueTokenOptions,
} from '../../src/auth/issue-token.js';
import { loadExampleEnv } from './example-env.js';

const env = loadExampleEnv();

export function issueTestToken(
  overrides: Partial<IssueTokenOptions> = {},
): string {
  return issueToken({
    secret: env.JWT_SECRET!,
    issuer: env.JWT_ISSUER!,
    audience: env.JWT_AUDIENCE!,
    subject: 'test-client',
    ttlSeconds: 300,
    ...overrides,
  });
}

export function authHeader(token = issueTestToken()): {
  authorization: string;
} {
  return { authorization: `Bearer ${token}` };
}
