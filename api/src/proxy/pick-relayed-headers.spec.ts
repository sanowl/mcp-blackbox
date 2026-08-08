import { pickRelayedHeaders } from './pick-relayed-headers';

describe('pickRelayedHeaders', () => {
  it('relays content-type, mcp-session-id, and www-authenticate', () => {
    const picked = pickRelayedHeaders({
      'content-type': 'application/json',
      'mcp-session-id': 'sess-1',
      'www-authenticate': 'Bearer resource_metadata="https://auth.example.com"',
    });
    expect(picked).toEqual({
      'content-type': 'application/json',
      'mcp-session-id': 'sess-1',
      'www-authenticate': 'Bearer resource_metadata="https://auth.example.com"',
    });
  });

  it('never drops www-authenticate — this is the exact header a 401 from an OAuth target needs', () => {
    const picked = pickRelayedHeaders({ 'www-authenticate': 'Bearer' });
    expect(picked['www-authenticate']).toBe('Bearer');
  });

  it('omits headers the target did not send, rather than including empty values', () => {
    const picked = pickRelayedHeaders({ 'content-type': 'application/json' });
    expect(picked).toEqual({ 'content-type': 'application/json' });
    expect('www-authenticate' in picked).toBe(false);
  });

  it('relays location, so a caller can act on a redirect the proxy refuses to follow', () => {
    const picked = pickRelayedHeaders({ location: 'https://mcp.example.com/moved' });
    expect(picked.location).toBe('https://mcp.example.com/moved');
  });

  it('does not relay headers outside the known set', () => {
    const picked = pickRelayedHeaders({ 'x-internal-target-secret': 'nope' });
    expect(picked).toEqual({});
  });
});
