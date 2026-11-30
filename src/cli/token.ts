import { issueToken } from '../auth/issue-token.js';
import { readArg, readIntegerArg } from './args.js';
import { tokenOptionsFromEnv } from '../auth/token-options-from-env.js';

const LOCAL_DEV_SECRET = 'local-dev-secret-change-me-0123456789abcdef';
const DEFAULT_TTL_SECONDS = 3600;

const secret = process.env.JWT_SECRET ?? LOCAL_DEV_SECRET;
if (process.env.JWT_SECRET === undefined) {
  process.stderr.write(
    'JWT_SECRET is not set: using the local development secret\n',
  );
}

process.stdout.write(
  issueToken({
    ...tokenOptionsFromEnv(secret),
    subject: readArg('sub') ?? 'local-dev',
    ttlSeconds: readIntegerArg('ttl', DEFAULT_TTL_SECONDS),
  }) + '\n',
);
