import { issueToken } from './auth/issue-token.js';
import { tokenOptionsFromEnv } from './auth/token-options-from-env.js';
import { DEFAULT_PORT } from './config/defaults.js';

const TOKEN_SUBJECT = 'docker-healthcheck';
const TOKEN_TTL_SECONDS = 30;
const REQUEST_TIMEOUT_MS = 3_000;

const port = process.env.PORT ?? String(DEFAULT_PORT);
const url = `http://127.0.0.1:${port}/health/ready`;

try {
  const token = issueToken({
    ...tokenOptionsFromEnv(process.env.JWT_SECRET ?? ''),
    subject: TOKEN_SUBJECT,
    ttlSeconds: TOKEN_TTL_SECONDS,
  });
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  process.exit(response.status === 200 ? 0 : 1);
} catch {
  process.exit(1);
}
