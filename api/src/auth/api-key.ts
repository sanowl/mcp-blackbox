import { createHash, timingSafeEqual } from 'crypto';

export const API_KEY_ENV = 'BLACKBOX_API_KEY';

/**
 * Routes the API key never guards. The proxy is addressed by an
 * unguessable target id and carries the caller's own credentials for the
 * real MCP server — putting a second key in front of it would mean every
 * MCP client needs blackbox's key just to make a call it is already
 * authenticated for.
 *
 * The probes are here for a different reason: a liveness check cannot hold a
 * credential, and neither answer discloses anything a caller could not learn
 * by watching whether its requests succeed.
 */
const UNGUARDED_PREFIXES = ['/t/'];
const UNGUARDED_PATHS = ['/health', '/ready'];

export function isUnguardedPath(path: string): boolean {
  if (UNGUARDED_PATHS.includes(path)) return true;
  return UNGUARDED_PREFIXES.some((prefix) => path === prefix.replace(/\/$/, '') || path.startsWith(prefix));
}

/**
 * Reads the key from any of the three places a caller can put it. The
 * query parameter exists for the WebSocket feed: browsers cannot set
 * headers on a WebSocket handshake.
 */
export function presentedKey(source: {
  authorization?: string;
  apiKeyHeader?: string;
  apiKeyQuery?: string;
}): string {
  if (source.apiKeyHeader) return source.apiKeyHeader;

  const authorization = source.authorization ?? '';
  if (/^bearer /i.test(authorization)) return authorization.slice('bearer '.length).trim();

  return source.apiKeyQuery ?? '';
}

/**
 * Compares digests rather than the raw values so the comparison is
 * constant time and does not leak the configured key's length —
 * timingSafeEqual throws outright on a length mismatch.
 */
export function matchesApiKey(presented: string, configured: string): boolean {
  if (!configured) return false;
  if (!presented) return false;

  const a = createHash('sha256').update(presented).digest();
  const b = createHash('sha256').update(configured).digest();

  return timingSafeEqual(a, b);
}
