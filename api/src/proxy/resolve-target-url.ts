export class InvalidSubPathError extends Error {}

/**
 * Builds the URL to dial from the registered target plus whatever the
 * caller addressed under the proxy.
 *
 * A target used to be a single endpoint, which is only true of one MCP
 * transport. The older HTTP+SSE transport is two endpoints — a GET that
 * opens the stream and a POST that carries messages, correlated by a
 * query parameter — and plenty of Streamable HTTP servers still mount
 * sibling paths next to the one you register. Addressing only
 * /t/:targetId made both unproxyable.
 *
 * The query string is concatenated rather than reparsed, so the bytes the
 * caller sent are the bytes the target sees: URLSearchParams would
 * normalise `+`, re-encode reserved characters and turn a valueless `?x`
 * into `?x=`, and a session id that survives a round trip through the
 * real server has no business being rewritten by the recorder.
 */
export function resolveTargetUrl(targetUrl: string, subPath: string | undefined, rawQuery = ''): string {
  const url = new URL(targetUrl);

  const segments = (subPath ?? '')
    .split('/')
    .filter((segment) => segment !== '' && segment !== '.');

  // A registered target is also a path prefix, and the promise of the
  // prefix is that a caller cannot leave it. Resolving `..` would let one
  // proxy URL reach an endpoint the target was never registered for, so
  // it is refused rather than normalised away.
  if (segments.includes('..')) {
    throw new InvalidSubPathError('Path traversal is not allowed in a proxy path');
  }

  if (segments.length > 0) {
    const base = url.pathname.endsWith('/') ? url.pathname.slice(0, -1) : url.pathname;
    url.pathname = `${base}/${segments.map(encodeURIComponent).join('/')}`;
  }

  const inbound = rawQuery.startsWith('?') ? rawQuery.slice(1) : rawQuery;
  if (inbound !== '') {
    const existing = url.search === '' ? '' : url.search.slice(1);
    url.search = existing === '' ? `?${inbound}` : `?${existing}&${inbound}`;
  }

  return url.toString();
}
