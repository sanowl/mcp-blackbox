import { fingerprintError, normalizeErrorMessage } from './fingerprint';

const base = { rpcMethod: null, toolName: null, errorCode: null, httpStatus: null, errorDetail: null };

describe('normalizeErrorMessage', () => {
  it('collapses the parts that change between identical failures', () => {
    const cases: Record<string, string> = {
      'request 0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0 failed': 'request <uuid> failed',
      'could not reach https://api.example.com/v1/x': 'could not reach <url>',
      'user ada@example.com is unknown': 'user <email> is unknown',
      'timed out after 4500ms': 'timed out after <n>ms',
      'failed at 2026-02-01T09:15:00Z': 'failed at <timestamp>',
    };
    for (const [input, want] of Object.entries(cases)) {
      expect(normalizeErrorMessage(input)).toBe(want);
    }
  });

  it('squashes whitespace and caps length', () => {
    expect(normalizeErrorMessage('  too    many\n spaces  ')).toBe('too many spaces');
    expect(normalizeErrorMessage('x'.repeat(500))).toHaveLength(300);
  });
});

describe('fingerprintError', () => {
  it('groups failures that differ only in volatile detail', () => {
    const a = fingerprintError({ ...base, rpcMethod: 'tools/call', toolName: 'search', errorDetail: 'timed out after 4500ms' });
    const b = fingerprintError({ ...base, rpcMethod: 'tools/call', toolName: 'search', errorDetail: 'timed out after 9100ms' });
    expect(a.hash).toBe(b.hash);
  });

  it('separates different tools failing the same way', () => {
    const a = fingerprintError({ ...base, toolName: 'search', errorDetail: 'boom' });
    const b = fingerprintError({ ...base, toolName: 'write', errorDetail: 'boom' });
    expect(a.hash).not.toBe(b.hash);
  });

  it('separates different error codes', () => {
    const a = fingerprintError({ ...base, toolName: 'search', errorCode: -32601, errorDetail: 'nope' });
    const b = fingerprintError({ ...base, toolName: 'search', errorCode: -32602, errorDetail: 'nope' });
    expect(a.hash).not.toBe(b.hash);
  });

  it('is stable and short', () => {
    const once = fingerprintError({ ...base, rpcMethod: 'tools/list', errorDetail: 'HTTP 500' });
    expect(once.hash).toHaveLength(16);
    expect(once.hash).toBe(fingerprintError({ ...base, rpcMethod: 'tools/list', errorDetail: 'HTTP 500' }).hash);
  });

  it('titles the group after the most specific thing it knows', () => {
    expect(fingerprintError({ ...base, rpcMethod: 'tools/call', toolName: 'search', errorCode: -32602, errorDetail: 'bad params' }).title)
      .toBe('search (-32602): bad params');
    expect(fingerprintError({ ...base, rpcMethod: 'tools/list', errorDetail: 'boom' }).title).toBe('tools/list: boom');
    expect(fingerprintError({ ...base, httpStatus: 503 }).title).toBe('HTTP 503: failed');
    expect(fingerprintError({ ...base }).title).toBe('request: failed');
  });
});
