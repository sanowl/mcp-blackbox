import { PLACEHOLDER, matchesPath, normalizeKey, readRedactionConfig, redactBody } from './redact';

describe('normalizeKey', () => {
  it('treats every spelling of a name as the same name', () => {
    for (const variant of ['apiKey', 'api_key', 'API-KEY', 'api key', 'Api.Key']) {
      expect(normalizeKey(variant)).toBe('apikey');
    }
  });
});

describe('redactBody', () => {
  it('replaces a credential-shaped key', () => {
    expect(redactBody({ apiKey: 'sk-live-1' })).toEqual({ apiKey: PLACEHOLDER });
  });

  it('leaves everything else alone', () => {
    expect(redactBody({ method: 'tools/call', limit: 5 })).toEqual({ method: 'tools/call', limit: 5 });
  });

  it('reaches into nested objects', () => {
    const out = redactBody({ params: { arguments: { password: 'hunter2', query: 'docs' } } });
    expect(out).toEqual({ params: { arguments: { password: PLACEHOLDER, query: 'docs' } } });
  });

  it('reaches into arrays', () => {
    const out = redactBody({ items: [{ token: 'a' }, { safe: 'b' }] });
    expect(out).toEqual({ items: [{ token: PLACEHOLDER }, { safe: 'b' }] });
  });

  it('redacts a whole subtree when the key itself is sensitive', () => {
    const out = redactBody({ credentials: { user: 'ada', password: 'hunter2' } });
    expect(out).toEqual({ credentials: PLACEHOLDER });
  });

  it('preserves key order so the trace still reads like the original call', () => {
    const out = redactBody({ zebra: 1, token: 'x', apple: 2 });
    expect(Object.keys(out as object)).toEqual(['zebra', 'token', 'apple']);
  });

  it('passes through primitives and null untouched', () => {
    expect(redactBody('plain')).toBe('plain');
    expect(redactBody(42)).toBe(42);
    expect(redactBody(null)).toBeNull();
    expect(redactBody(undefined)).toBeUndefined();
  });

  it('honours extra configured keys', () => {
    const config = { keys: ['customerRef'], paths: [], placeholder: PLACEHOLDER };
    expect(redactBody({ customerRef: 'c-1', other: 'keep' }, config)).toEqual({
      customerRef: PLACEHOLDER,
      other: 'keep',
    });
  });

  it('honours an exact configured path', () => {
    const config = { keys: [], paths: ['params.arguments.query'], placeholder: PLACEHOLDER };
    const out = redactBody({ params: { arguments: { query: 'secret', limit: 5 } } }, config);
    expect(out).toEqual({ params: { arguments: { query: PLACEHOLDER, limit: 5 } } });
  });

  it('honours a wildcard path at any depth', () => {
    const config = { keys: [], paths: ['**.ssn'], placeholder: PLACEHOLDER };
    const out = redactBody({ a: { b: { ssn: '111' } }, ssn: '222' }, config);
    expect(out).toEqual({ a: { b: { ssn: PLACEHOLDER } }, ssn: PLACEHOLDER });
  });

  it('honours a single-segment wildcard', () => {
    const config = { keys: [], paths: ['params.*.query'], placeholder: PLACEHOLDER };
    const out = redactBody({ params: { arguments: { query: 'secret' } } }, config);
    expect(out).toEqual({ params: { arguments: { query: PLACEHOLDER } } });
  });

  it('does not blow up on a deeply nested payload', () => {
    let node: Record<string, unknown> = { token: 'deep' };
    for (let i = 0; i < 60; i++) node = { nested: node };
    expect(() => redactBody(node)).not.toThrow();
  });

  it('does not mutate the input', () => {
    const input = { token: 'original' };
    redactBody(input);
    expect(input.token).toBe('original');
  });
});

describe('matchesPath', () => {
  it('matches exactly, by single wildcard, and by deep wildcard', () => {
    expect(matchesPath(['a', 'b'], ['a', 'b'])).toBe(true);
    expect(matchesPath(['a', 'b'], ['a', '*'])).toBe(true);
    expect(matchesPath(['a', 'b', 'c'], ['**', 'c'])).toBe(true);
  });

  it('does not match a partial path', () => {
    expect(matchesPath(['a', 'b'], ['a'])).toBe(false);
    expect(matchesPath(['a'], ['a', 'b'])).toBe(false);
  });
});

describe('readRedactionConfig', () => {
  it('adds configured keys on top of the defaults', () => {
    const config = readRedactionConfig({ keys: 'customerRef, internalId' });
    expect(config.keys).toContain('authorization');
    expect(config.keys).toContain('customerRef');
    expect(config.keys).toContain('internalId');
  });

  it('reads a comma separated path list', () => {
    expect(readRedactionConfig({ paths: 'a.b, **.ssn' }).paths).toEqual(['a.b', '**.ssn']);
  });

  it('is just the defaults when nothing is configured', () => {
    const config = readRedactionConfig({});
    expect(config.paths).toEqual([]);
    expect(config.keys).toContain('password');
  });
});
