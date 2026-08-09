import { TracesService } from './traces.service';
import { PLACEHOLDER } from '../redaction/redact';

function serviceWith(options: { env?: Record<string, string>; existing?: any } = {}) {
  const saved: any[] = [];
  const broadcast: any[] = [];

  const repo = {
    create: (entity: any) => entity,
    save: (entity: any) => {
      saved.push({ ...entity });
      return Promise.resolve(entity);
    },
    findOne: () => Promise.resolve(options.existing ?? null),
  } as any;

  const events = { broadcastTrace: (trace: any) => broadcast.push(trace) } as any;
  const config = { get: (key: string) => (options.env ?? {})[key] } as any;

  return { service: new TracesService(repo, events, config), saved, broadcast };
}

const base = {
  targetId: 'target-1',
  status: 'ok' as const,
  httpStatus: 200,
  latencyMs: 12,
  errorDetail: null,
  responseBody: null,
};

describe('TracesService.record redaction', () => {
  it('redacts credentials in the request before storing', async () => {
    const { service, saved } = serviceWith();
    await service.record({
      ...base,
      requestBody: { method: 'tools/call', params: { arguments: { password: 'hunter2', q: 'docs' } } },
    });
    expect(saved[0].requestBody).toEqual({
      method: 'tools/call',
      params: { arguments: { password: PLACEHOLDER, q: 'docs' } },
    });
  });

  it('redacts credentials the target sent back', async () => {
    const { service, saved } = serviceWith();
    await service.record({ ...base, requestBody: null, responseBody: { result: { apiKey: 'sk-1', content: 'kept' } } });
    expect(saved[0].responseBody).toEqual({ result: { apiKey: PLACEHOLDER, content: 'kept' } });
  });

  it('broadcasts the redacted trace, not the original', async () => {
    const { service, broadcast } = serviceWith();
    await service.record({ ...base, requestBody: { token: 'live-token' } });
    expect(JSON.stringify(broadcast[0])).not.toContain('live-token');
  });

  it('does not mutate the caller payload', async () => {
    const { service } = serviceWith();
    const requestBody = { token: 'original' };
    await service.record({ ...base, requestBody });
    expect(requestBody.token).toBe('original');
  });

  it('honours REDACT_KEYS and REDACT_PATHS', async () => {
    const keyed = serviceWith({ env: { REDACT_KEYS: 'customerRef' } });
    await keyed.service.record({ ...base, requestBody: { customerRef: 'c-1', keep: 'yes' } });
    expect(keyed.saved[0].requestBody).toEqual({ customerRef: PLACEHOLDER, keep: 'yes' });

    const pathed = serviceWith({ env: { REDACT_PATHS: 'params.arguments.query' } });
    await pathed.service.record({ ...base, requestBody: { params: { arguments: { query: 'x', limit: 5 } } } });
    expect(pathed.saved[0].requestBody).toEqual({ params: { arguments: { query: PLACEHOLDER, limit: 5 } } });
  });
});

describe('TracesService.record decoding', () => {
  it('indexes the method and id off the request', async () => {
    const { service, saved } = serviceWith();
    await service.record({ ...base, requestBody: { jsonrpc: '2.0', id: 7, method: 'tools/list' } });
    expect(saved[0].rpcMethod).toBe('tools/list');
    expect(saved[0].rpcId).toBe('7');
    expect(saved[0].batchSize).toBe(1);
  });

  it('indexes the tool name of a tools/call', async () => {
    const { service, saved } = serviceWith();
    await service.record({
      ...base,
      requestBody: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_docs' } },
    });
    expect(saved[0].toolName).toBe('search_docs');
  });

  it('marks a notification', async () => {
    const { service, saved } = serviceWith();
    await service.record({ ...base, requestBody: { jsonrpc: '2.0', method: 'notifications/initialized' } });
    expect(saved[0].isNotification).toBe(true);
    expect(saved[0].rpcId).toBeNull();
  });

  it('records the batch size', async () => {
    const { service, saved } = serviceWith();
    await service.record({
      ...base,
      requestBody: [
        { jsonrpc: '2.0', id: 1, method: 'tools/list' },
        { jsonrpc: '2.0', id: 2, method: 'resources/list' },
      ],
    });
    expect(saved[0].batchSize).toBe(2);
  });

  it('indexes a JSON-RPC error code off the response', async () => {
    const { service, saved } = serviceWith();
    await service.record({
      ...base,
      requestBody: { jsonrpc: '2.0', id: 1, method: 'tools/nope' },
      responseBody: { jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'Method not found' } },
    });
    expect(saved[0].errorCode).toBe(-32601);
  });

  it('flags a tool failure hiding inside a successful response', async () => {
    const { service, saved } = serviceWith();
    await service.record({
      ...base,
      requestBody: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'delete_doc' } },
      responseBody: { jsonrpc: '2.0', id: 1, result: { isError: true, content: [] } },
    });
    expect(saved[0].toolFailed).toBe(true);
    expect(saved[0].status).toBe('ok');
  });

  it('stores the session id it was given', async () => {
    const { service, saved } = serviceWith();
    await service.record({ ...base, requestBody: null, sessionId: 'session-9' });
    expect(saved[0].sessionId).toBe('session-9');
  });

  it('leaves the decoded columns null for a body that is not JSON-RPC', async () => {
    const { service, saved } = serviceWith();
    await service.record({ ...base, requestBody: 'not an envelope' });
    expect(saved[0].rpcMethod).toBeNull();
    expect(saved[0].batchSize).toBe(0);
  });
});

describe('decoding and redaction together', () => {
  it('decodes off the original payload, so placeholders never reach the indexed columns', async () => {
    const { service, saved } = serviceWith({ env: { REDACT_PATHS: 'params.name' } });
    await service.record({
      ...base,
      requestBody: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_docs' } },
    });
    expect(saved[0].toolName).toBe('search_docs');
    expect((saved[0].requestBody as any).params.name).toBe(PLACEHOLDER);
  });

  it('indexes a call whose arguments carry a credential, and still redacts it', async () => {
    const { service, saved } = serviceWith();
    await service.record({
      ...base,
      requestBody: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'login', arguments: { password: 'hunter2' } },
      },
      responseBody: { jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'denied' } },
    });
    expect(saved[0].toolName).toBe('login');
    expect(saved[0].errorCode).toBe(-32000);
    expect(JSON.stringify(saved[0].requestBody)).not.toContain('hunter2');
  });
});

describe('TracesService pinning', () => {
  it('pins a failure the moment it is recorded', async () => {
    const { service, saved } = serviceWith();
    await service.record({ ...base, status: 'error', errorDetail: 'boom', requestBody: null });
    expect(saved[0].pinned).toBe(true);
  });

  it('leaves a successful call unpinned, so retention can age it out', async () => {
    const { service, saved } = serviceWith();
    await service.record({ ...base, requestBody: null });
    expect(saved[0].pinned).toBe(false);
  });

  it('pins a trace that was not pinned', async () => {
    const { service, saved } = serviceWith({ existing: { id: 'trace-1', pinned: false } });
    const updated = await service.setPinned('trace-1', true);
    expect(updated.pinned).toBe(true);
    expect(saved[0].pinned).toBe(true);
  });

  it('unpins a trace that was pinned', async () => {
    const { service, saved } = serviceWith({ existing: { id: 'trace-1', pinned: true } });
    const updated = await service.setPinned('trace-1', false);
    expect(updated.pinned).toBe(false);
    expect(saved[0].pinned).toBe(false);
  });

  it('does not write when the state already matches', async () => {
    const { service, saved } = serviceWith({ existing: { id: 'trace-1', pinned: true } });
    await service.setPinned('trace-1', true);
    expect(saved).toHaveLength(0);
  });

  it('reports an unknown trace as not found, not as a server error', async () => {
    const { service } = serviceWith();
    await expect(service.setPinned('missing', true)).rejects.toMatchObject({ status: 404 });
  });
});

describe('TracesService.findOneOrFail', () => {
  it('returns the trace when it exists', async () => {
    const { service } = serviceWith({ existing: { id: 'trace-1', pinned: false } });
    expect((await service.findOneOrFail('trace-1')).id).toBe('trace-1');
  });

  it('raises a 404 for a trace that does not exist', async () => {
    const { service } = serviceWith();
    await expect(service.findOneOrFail('missing')).rejects.toMatchObject({ status: 404 });
  });
});

describe('TracesService fingerprinting', () => {
  it('fingerprints a failure so it can be grouped', async () => {
    const { service, saved } = serviceWith();

    await service.record({
      ...base,
      status: 'error',
      errorDetail: 'timed out after 4500ms',
      requestBody: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search' } },
    });

    expect(saved[0].fingerprintHash).toEqual(expect.any(String));
    expect(saved[0].fingerprintHash).toHaveLength(16);
  });

  it('gives the same fingerprint to the same problem with different volatile detail', async () => {
    const first = serviceWith();
    const second = serviceWith();
    const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search' } };

    await first.service.record({ ...base, status: 'error', errorDetail: 'timed out after 4500ms', requestBody: call });
    await second.service.record({ ...base, status: 'error', errorDetail: 'timed out after 9100ms', requestBody: call });

    expect(first.saved[0].fingerprintHash).toBe(second.saved[0].fingerprintHash);
  });

  it('gives different problems different fingerprints', async () => {
    const timeout = serviceWith();
    const params = serviceWith();
    const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search' } };

    await timeout.service.record({ ...base, status: 'error', errorDetail: 'timed out', requestBody: call });
    await params.service.record({
      ...base,
      status: 'error',
      errorDetail: 'invalid params',
      requestBody: call,
      responseBody: { jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'invalid params' } },
    });

    expect(timeout.saved[0].fingerprintHash).not.toBe(params.saved[0].fingerprintHash);
  });

  it('does not fingerprint a successful call', async () => {
    const { service, saved } = serviceWith();

    await service.record({ ...base, requestBody: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });

    expect(saved[0].fingerprintHash).toBeNull();
  });
});

describe('TracesService.record capture limits', () => {
  const bigBody = (chars: number) => ({ jsonrpc: '2.0', result: { text: 'x'.repeat(chars) } });

  it('stores an ordinary body untouched', async () => {
    const { service, saved } = serviceWith();
    await service.record({ ...base, requestBody: { method: 'tools/list' } });

    expect(saved[0].requestBody).toEqual({ method: 'tools/list' });
    expect(saved[0].truncated).toBe(false);
  });

  it('replaces an oversized response with a marker and says so', async () => {
    const { service, saved } = serviceWith({ env: { MAX_CAPTURED_BYTES: '1kb' } });
    await service.record({ ...base, requestBody: null, responseBody: bigBody(5000) });

    expect(saved[0].truncated).toBe(true);
    expect(saved[0].responseBody).toMatchObject({ __blackboxTruncated: true });
    expect((saved[0].responseBody as any).bytes).toBeGreaterThan(1024);
    expect((saved[0].responseBody as any).preview).toContain('"jsonrpc":"2.0"');
  });

  it('caps an oversized request as well', async () => {
    const { service, saved } = serviceWith({ env: { MAX_CAPTURED_BYTES: '1kb' } });
    await service.record({ ...base, requestBody: bigBody(5000) });

    expect(saved[0].truncated).toBe(true);
    expect(saved[0].requestBody).toMatchObject({ __blackboxTruncated: true });
  });

  it('still decodes the JSON-RPC facts off a body it had to truncate', async () => {
    const { service, saved } = serviceWith({ env: { MAX_CAPTURED_BYTES: '1kb' } });
    await service.record({
      ...base,
      requestBody: {
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: { name: 'summarise', arguments: { document: 'y'.repeat(5000) } },
      },
    });

    expect(saved[0].truncated).toBe(true);
    expect(saved[0].rpcMethod).toBe('tools/call');
    expect(saved[0].toolName).toBe('summarise');
    expect(saved[0].rpcId).toBe('7');
  });

  it('redacts before it truncates, so a preview cannot leak a credential', async () => {
    const { service, saved } = serviceWith({ env: { MAX_CAPTURED_BYTES: '200' } });
    await service.record({
      ...base,
      requestBody: { token: 'live-secret-value', padding: 'z'.repeat(2000) },
    });

    const stored = JSON.stringify(saved[0].requestBody);
    expect(stored).not.toContain('live-secret-value');
    expect(stored).toContain(PLACEHOLDER);
  });

  it('leaves bodies alone when the limit is turned off', async () => {
    const { service, saved } = serviceWith({ env: { MAX_CAPTURED_BYTES: '0' } });
    await service.record({ ...base, requestBody: bigBody(200_000) });

    expect(saved[0].truncated).toBe(false);
    expect((saved[0].requestBody as any).result.text).toHaveLength(200_000);
  });

  it('broadcasts the same truncated trace it stored', async () => {
    const { service, broadcast } = serviceWith({ env: { MAX_CAPTURED_BYTES: '1kb' } });
    await service.record({ ...base, requestBody: bigBody(5000) });

    expect(broadcast[0].truncated).toBe(true);
    expect(JSON.stringify(broadcast[0]).length).toBeLessThan(5000);
  });
});
