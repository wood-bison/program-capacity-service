import {
  DEFAULT_JWT_AUDIENCE,
  DEFAULT_JWT_ISSUER,
} from '../config/defaults.js';
import type { IssueTokenOptions } from './issue-token.js';

export function tokenOptionsFromEnv(
  secret: string,
): Pick<IssueTokenOptions, 'secret' | 'issuer' | 'audience'> {
  return {
    secret,
    issuer: process.env.JWT_ISSUER ?? DEFAULT_JWT_ISSUER,
    audience: process.env.JWT_AUDIENCE ?? DEFAULT_JWT_AUDIENCE,
  };
}
