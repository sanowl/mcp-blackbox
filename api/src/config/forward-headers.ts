/**
 * Headers the proxy refuses to forward whatever the configuration says.
 *
 * host and content-length describe the connection blackbox is making, not
 * the one it received: forwarding the inbound values would point the
 * target at the wrong virtual host and contradict the body actually being
 * sent. The rest are hop-by-hop headers, which by definition belong to a
 * single connection and are meaningless to relay.
 */
export const NEVER_FORWARDED = [
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'upgrade',
  'te',
  'trailer',
  'proxy-authorization',
  'proxy-connection',
  // Managed by buildForwardHeaders itself, so an override here would be
  // silently ignored — better to reject it than to appear to honour it.
  'accept',
  'content-type',
];

/**
 * Reads the extra request headers a deployment wants relayed to its
 * targets, on top of the MCP transport set that is always forwarded.
 *
 * The default set covers what the MCP spec depends on, which is not what
 * every real server depends on: plenty of them authenticate with
 * x-api-key, or route on a tenant header. Without this, blackbox is
 * transparent to the protocol and opaque to the deployment — the call
 * works against the real server and 401s through the recorder.
 */
export function readForwardHeaders(configured: string | undefined): string[] {
  const denied = new Set(NEVER_FORWARDED);

  const names = (configured ?? '')
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter((name) => name !== '' && isHeaderName(name) && !denied.has(name));

  return [...new Set(names)];
}

/**
 * Rejects anything that is not a token per RFC 7230, so a stray quote or
 * newline in the environment cannot become a header injection.
 */
function isHeaderName(value: string): boolean {
  return /^[!#$%&'*+.^_`|~0-9a-z-]+$/.test(value);
}
