const BEARER_SCHEME = /^Bearer\s+(\S+)$/i;
const BASIC_SCHEME = /^Basic\s+(\S+)$/i;

export function extractBearerToken(
  header: string | undefined,
): string | undefined {
  return BEARER_SCHEME.exec(header?.trim() ?? '')?.[1];
}

export function extractBasicPassword(
  header: string | undefined,
): string | undefined {
  const credentials = BASIC_SCHEME.exec(header?.trim() ?? '')?.[1];
  if (credentials === undefined) return undefined;
  const decoded = Buffer.from(credentials, 'base64').toString('utf8');
  const separator = decoded.indexOf(':');
  if (separator < 0) return undefined;
  return decoded.slice(separator + 1) || undefined;
}
