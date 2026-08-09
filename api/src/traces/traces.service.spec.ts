import { TracesService } from './traces.service';
import { PLACEHOLDER } from '../redaction/redact';

function serviceWith(env: Record<string, string> = {}) {
  const saved: any[] = [];
  const broadcast: any[] = [];

  const repo = {
    create: (entity: any) => entity,
    save: (entity: any) => {
      saved.push(entity);
      return Promise.resolve({ id: 'trace-1', ...entity });
    },
  } as any;

  const events = { broadcastTrace: (trace: any) => broadcast.push(trace) } as any;
  const config = { get: (key: string) => env[key] } as any;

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

    await service.record({
      ...base,
      requestBody: null,
      responseBody: { result: { apiKey: 'sk-live-1', content: 'kept' } },
    });

    expect(saved[0].responseBody).toEqual({ result: { apiKey: PLACEHOLDER, content: 'kept' } });
  });

  it('broadcasts the redacted trace, not the original', async () => {
    const { service, broadcast } = serviceWith();

    await service.record({ ...base, requestBody: { token: 'live-token' } });

    expect(JSON.stringify(broadcast[0])).not.toContain('live-token');
    expect(broadcast[0].requestBody).toEqual({ token: PLACEHOLDER });
  });

  it('does not mutate the caller\u2019s payload', async () => {
    const { service } = serviceWith();
    const requestBody = { token: 'original' };

    await service.record({ ...base, requestBody });

    expect(requestBody.token).toBe('original');
  });

  it('honours REDACT_KEYS', async () => {
    const { service, saved } = serviceWith({ REDACT_KEYS: 'customerRef' });

    await service.record({ ...base, requestBody: { customerRef: 'c-1', keep: 'yes' } });

    expect(saved[0].requestBody).toEqual({ customerRef: PLACEHOLDER, keep: 'yes' });
  });

  it('honours REDACT_PATHS', async () => {
    const { service, saved } = serviceWith({ REDACT_PATHS: 'params.arguments.query' });

    await service.record({ ...base, requestBody: { params: { arguments: { query: 'secret', limit: 5 } } } });

    expect(saved[0].requestBody).toEqual({ params: { arguments: { query: PLACEHOLDER, limit: 5 } } });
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
    expect(saved[0].toolName).toBeNull();
    expect(saved[0].batchSize).toBe(0);
  });

  it('still pins failures', async () => {
    const { service, saved } = serviceWith();

    await service.record({ ...base, status: 'error', requestBody: null });

    expect(saved[0].pinned).toBe(true);
  });
});

describe('decoding and redaction together', () => {
  it('decodes off the original payload, so placeholders never reach the indexed columns', async () => {
    const { service, saved } = serviceWith({ REDACT_PATHS: 'params.name' });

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
