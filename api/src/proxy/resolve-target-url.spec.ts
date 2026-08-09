import { InvalidSubPathError, resolveTargetUrl } from './resolve-target-url';

describe('resolveTargetUrl', () => {
  it('is the target itself when nothing was addressed under it', () => {
    expect(resolveTargetUrl('https://example.com/mcp', undefined)).toBe('https://example.com/mcp');
    expect(resolveTargetUrl('https://example.com/mcp', '')).toBe('https://example.com/mcp');
  });

  it('appends a sub path under the registered path', () => {
    expect(resolveTargetUrl('https://example.com/mcp', 'messages')).toBe('https://example.com/mcp/messages');
  });

  it('does not double the slash when the target has a trailing one', () => {
    expect(resolveTargetUrl('https://example.com/mcp/', 'messages')).toBe('https://example.com/mcp/messages');
  });

  it('appends to a target that has no path of its own', () => {
    expect(resolveTargetUrl('https://example.com', 'sse')).toBe('https://example.com/sse');
  });

  it('keeps a nested sub path', () => {
    expect(resolveTargetUrl('https://example.com/mcp', 'v1/messages')).toBe('https://example.com/mcp/v1/messages');
  });

  it('ignores empty and current-directory segments', () => {
    expect(resolveTargetUrl('https://example.com/mcp', '/messages/')).toBe('https://example.com/mcp/messages');
    expect(resolveTargetUrl('https://example.com/mcp', './messages')).toBe('https://example.com/mcp/messages');
    expect(resolveTargetUrl('https://example.com/mcp', 'v1//messages')).toBe('https://example.com/mcp/v1/messages');
  });

  it('refuses to let a caller climb out of the registered path', () => {
    expect(() => resolveTargetUrl('https://example.com/mcp', '../admin')).toThrow(InvalidSubPathError);
    expect(() => resolveTargetUrl('https://example.com/mcp', 'v1/../../admin')).toThrow(InvalidSubPathError);
    expect(() => resolveTargetUrl('https://example.com/mcp', '..')).toThrow(InvalidSubPathError);
  });

  it('escapes a segment that needs it', () => {
    expect(resolveTargetUrl('https://example.com/mcp', 'a b')).toBe('https://example.com/mcp/a%20b');
  });

  it('carries the inbound query string through', () => {
    expect(resolveTargetUrl('https://example.com/messages', undefined, '?sessionId=abc')).toBe(
      'https://example.com/messages?sessionId=abc',
    );
  });

  it('accepts a query string with or without its leading question mark', () => {
    expect(resolveTargetUrl('https://example.com/m', undefined, 'a=1')).toBe('https://example.com/m?a=1');
  });

  it('relays the query byte for byte rather than normalising it', () => {
    const resolved = resolveTargetUrl('https://example.com/m', undefined, '?q=a+b&flag&odd=%2Ffoo');
    expect(resolved).toBe('https://example.com/m?q=a+b&flag&odd=%2Ffoo');
  });

  it('merges the inbound query with one the target was registered with', () => {
    expect(resolveTargetUrl('https://example.com/m?tenant=acme', undefined, '?sessionId=abc')).toBe(
      'https://example.com/m?tenant=acme&sessionId=abc',
    );
  });

  it('keeps the target query when the caller sent none', () => {
    expect(resolveTargetUrl('https://example.com/m?tenant=acme', 'messages')).toBe(
      'https://example.com/m/messages?tenant=acme',
    );
  });

  it('keeps a non-default port', () => {
    expect(resolveTargetUrl('http://example.com:8931/mcp', 'messages')).toBe('http://example.com:8931/mcp/messages');
  });
});
