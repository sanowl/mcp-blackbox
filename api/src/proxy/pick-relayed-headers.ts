// The response headers a caller actually needs relayed back through
// the proxy. www-authenticate matters as much as the status code: a
// 401 from an OAuth-protected target is useless to the client without
// it, since that header is where the client discovers where to
// authenticate.
export const RELAYED_RESPONSE_HEADERS = ['content-type', 'mcp-session-id', 'www-authenticate', 'location'];

export function pickRelayedHeaders(source: Record<string, string>): Record<string, string> {
  const picked: Record<string, string> = {};
  for (const name of RELAYED_RESPONSE_HEADERS) {
    const value = source[name];
    if (value) picked[name] = value;
  }
  return picked;
}
