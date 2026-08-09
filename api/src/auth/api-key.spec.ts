import { isUnguardedPath, matchesApiKey, presentedKey } from './api-key';

describe('presentedKey', () => {
  it('reads a bearer token', () => {
    expect(presentedKey({ authorization: 'Bearer s3cret' })).toBe('s3cret');
  });

  it('accepts any casing of the bearer scheme', () => {
    expect(presentedKey({ authorization: 'bearer s3cret' })).toBe('s3cret');
    expect(presentedKey({ authorization: 'BEARER s3cret' })).toBe('s3cret');
  });

  it('reads the x-api-key header', () => {
    expect(presentedKey({ apiKeyHeader: 's3cret' })).toBe('s3cret');
  });

  it('reads the query parameter the websocket handshake has to use', () => {
    expect(presentedKey({ apiKeyQuery: 's3cret' })).toBe('s3cret');
  });

  it('prefers the header over the query parameter', () => {
    expect(presentedKey({ apiKeyHeader: 'from-header', apiKeyQuery: 'from-query' })).toBe('from-header');
  });

  it('ignores a non-bearer authorization scheme', () => {
    expect(presentedKey({ authorization: 'Basic dXNlcjpwYXNz' })).toBe('');
  });

  it('is empty when nothing was supplied', () => {
    expect(presentedKey({})).toBe('');
  });
});

describe('matchesApiKey', () => {
  it('accepts the configured key', () => {
    expect(matchesApiKey('s3cret', 's3cret')).toBe(true);
  });

  it('rejects a different key', () => {
    expect(matchesApiKey('nope', 's3cret')).toBe(false);
  });

  it('rejects a key of a different length without throwing', () => {
    expect(matchesApiKey('short', 'a-much-longer-configured-key')).toBe(false);
    expect(matchesApiKey('a-much-longer-presented-key', 'short')).toBe(false);
  });

  it('rejects an empty presented key', () => {
    expect(matchesApiKey('', 's3cret')).toBe(false);
  });

  it('never matches when no key is configured', () => {
    expect(matchesApiKey('anything', '')).toBe(false);
    expect(matchesApiKey('', '')).toBe(false);
  });

  it('is not fooled by a prefix of the real key', () => {
    expect(matchesApiKey('s3cre', 's3cret')).toBe(false);
    expect(matchesApiKey('s3cret-and-more', 's3cret')).toBe(false);
  });
});

describe('isUnguardedPath', () => {
  it('leaves the proxy open — MCP clients carry their own credentials', () => {
    expect(isUnguardedPath('/t/abc-123')).toBe(true);
    expect(isUnguardedPath('/t/abc-123/messages')).toBe(true);
  });

  it('guards the management API', () => {
    expect(isUnguardedPath('/targets')).toBe(false);
    expect(isUnguardedPath('/traces')).toBe(false);
    expect(isUnguardedPath('/traces/abc-123')).toBe(false);
  });

  it('does not treat a lookalike prefix as the proxy', () => {
    expect(isUnguardedPath('/targets/abc')).toBe(false);
    expect(isUnguardedPath('/take')).toBe(false);
    expect(isUnguardedPath('/traces/t/1')).toBe(false);
  });
});

describe('the probe endpoints', () => {
  it('are not guarded, because a probe cannot hold a credential', () => {
    expect(isUnguardedPath('/health')).toBe(true);
    expect(isUnguardedPath('/ready')).toBe(true);
  });

  it('does not exempt paths that merely start the same way', () => {
    expect(isUnguardedPath('/healthz')).toBe(false);
    expect(isUnguardedPath('/health/secrets')).toBe(false);
    expect(isUnguardedPath('/ready-made')).toBe(false);
  });
});
