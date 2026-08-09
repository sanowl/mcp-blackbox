import * as http from 'http';
import { AddressInfo } from 'net';
import { ReplayService, containsPlaceholder } from './replay.service';
import { PLACEHOLDER } from '../redaction/redact';
import { RecordTraceInput } from '../traces/traces.service';

interface Fake {
  url: string;
  received: { body: string; headers: http.IncomingHttpHeaders }[];
  close: () => Promise<void>;
}

async function serve(handler: (req: http.IncomingMessage, res: http.ServerResponse) => void): Promise<Fake> {
  const received: Fake['received'] = [];

  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      received.push({ body, headers: req.headers });
      handler(req, res);
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    received,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

const storedTrace = (overrides: Record<string, unknown> = {}) => ({
  id: 'trace-1',
  targetId: 'target-1',
  requestPath: null,
  requestMethod: 'POST',
  requestBody: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search' } },
  responseBody: { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'first answer' }] } },
  status: 'ok',
  httpStatus: 200,
  latencyMs: 42,
  errorDetail: null,
  sessionId: null,
  timestamp: new Date('2026-08-01T10:00:00Z'),
  ...overrides,
});

function serviceFor(targetUrl: string, trace: Record<string, unknown> = storedTrace(), env: Record<string, string> = {}) {
  const recorded: RecordTraceInput[] = [];

  const traces = {
    findOneOrFail: async () => trace,
    record: async (input: RecordTraceInput) => {
      recorded.push(input);
      return { ...input, id: 'trace-replayed' } as any;
    },
  } as any;

  const targets = { findOneOrFail: async (id: string) => ({ id, name: 'target', targetUrl }) } as any;
  const config = { get: (key: string) => ({ ALLOW_PRIVATE_TARGETS: 'true', ...env })[key] } as any;

  return { service: new ReplayService(traces, targets, config), recorded };
}

describe('ReplayService', () => {
  it('calls the target again and reports an identical response as identical', async () => {
    const target = await serve((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'first answer' }] } }));
    });
    const { service } = serviceFor(target.url);

    const outcome = await service.replay('trace-1');

    expect(outcome.identical).toBe(true);
    expect(outcome.diff.changes).toEqual([]);
    expect(outcome.replay.httpStatus).toBe(200);
    expect(outcome.original.latencyMs).toBe(42);

    await target.close();
  });

  it('sends the recorded request', async () => {
    const target = await serve((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{}');
    });
    const { service } = serviceFor(target.url);

    await service.replay('trace-1');

    expect(JSON.parse(target.received[0].body)).toEqual({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'search' },
    });

    await target.close();
  });

  it('says what changed when the target answers differently', async () => {
    const target = await serve((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'second answer' }] } }));
    });
    const { service } = serviceFor(target.url);

    const outcome = await service.replay('trace-1');

    expect(outcome.identical).toBe(false);
    expect(outcome.diff.changes).toEqual([
      { path: 'result.content.0.text', kind: 'changed', before: 'first answer', after: 'second answer' },
    ]);

    await target.close();
  });

  it('ignores the differences the caller says are noise', async () => {
    const target = await serve((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { at: 'now', ok: true } }));
    });
    const trace = storedTrace({ responseBody: { jsonrpc: '2.0', id: 1, result: { at: 'then', ok: true } } });
    const { service } = serviceFor(target.url, trace);

    expect((await service.replay('trace-1', { ignorePaths: ['result.at'] })).identical).toBe(true);

    await target.close();
  });

  it('records a failure that reproduces as a failure', async () => {
    const target = await serve((_req, res) => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end('{"error":"still broken"}');
    });
    const { service } = serviceFor(target.url);

    const outcome = await service.replay('trace-1');

    expect(outcome.replay.status).toBe('error');
    expect(outcome.replay.errorDetail).toBe('HTTP 500');

    await target.close();
  });

  it('reports a target that has gone away rather than throwing', async () => {
    const target = await serve((_req, res) => res.end());
    const gone = target.url;
    await target.close();

    const { service } = serviceFor(gone);
    const outcome = await service.replay('trace-1');

    expect(outcome.replay.status).toBe('error');
    expect(outcome.replay.errorDetail).toBeTruthy();
    expect(outcome.identical).toBe(false);
  });

  describe('when the stored request was redacted', () => {
    const redacted = storedTrace({
      requestBody: { jsonrpc: '2.0', method: 'tools/call', params: { arguments: { apiKey: PLACEHOLDER } } },
    });

    it('refuses, because replaying [redacted] answers a question nobody asked', async () => {
      const target = await serve((_req, res) => res.end('{}'));
      const { service } = serviceFor(target.url, redacted);

      await expect(service.replay('trace-1')).rejects.toMatchObject({ status: 409 });
      expect(target.received).toHaveLength(0);

      await target.close();
    });

    it('sends it anyway when told to', async () => {
      const target = await serve((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{}');
      });
      const { service } = serviceFor(target.url, redacted);

      await service.replay('trace-1', { allowRedacted: true });

      expect(target.received[0].body).toContain(PLACEHOLDER);

      await target.close();
    });

    it('takes the real value from headers instead', async () => {
      const target = await serve((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{}');
      });
      const { service } = serviceFor(target.url, redacted);

      await service.replay('trace-1', { allowRedacted: true, headers: { Authorization: 'Bearer real-token' } });

      expect(target.received[0].headers['authorization']).toBe('Bearer real-token');

      await target.close();
    });
  });

  it('refuses a trace with no request body to send', async () => {
    const target = await serve((_req, res) => res.end('{}'));
    const { service } = serviceFor(target.url, storedTrace({ requestBody: null }));

    await expect(service.replay('trace-1')).rejects.toMatchObject({ status: 409 });

    await target.close();
  });

  it('does not record the replay unless asked', async () => {
    const target = await serve((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{}');
    });
    const { service, recorded } = serviceFor(target.url);

    const outcome = await service.replay('trace-1');

    expect(recorded).toHaveLength(0);
    expect(outcome.recordedTraceId).toBeNull();

    await target.close();
  });

  it('records the replay as its own trace when asked', async () => {
    const target = await serve((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"jsonrpc":"2.0","id":1,"result":{}}');
    });
    const { service, recorded } = serviceFor(target.url);

    const outcome = await service.replay('trace-1', { record: true });

    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({ targetId: 'target-1', status: 'ok' });
    expect(outcome.recordedTraceId).toBe('trace-replayed');

    await target.close();
  });

  it('carries the recorded session id, so a replay lands in the same session', async () => {
    const target = await serve((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{}');
    });
    const { service } = serviceFor(target.url, storedTrace({ sessionId: 'sess-9' }));

    await service.replay('trace-1');

    expect(target.received[0].headers['mcp-session-id']).toBe('sess-9');

    await target.close();
  });

  describe('the endpoint it dials', () => {
    it('replays against the path the call was made to, not the target base', async () => {
      const target = await serve((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{}');
      });
      const { service } = serviceFor(`${target.url}/mcp`, storedTrace({ requestPath: 'messages' }));

      const outcome = await service.replay('trace-1');

      expect(target.received).toHaveLength(1);
      expect(outcome.replayedUrl).toBe(`${target.url}/mcp/messages`);

      await target.close();
    });

    it('replays against the target itself when that is where the call went', async () => {
      const target = await serve((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{}');
      });
      const { service } = serviceFor(`${target.url}/mcp`);

      expect((await service.replay('trace-1')).replayedUrl).toBe(`${target.url}/mcp`);

      await target.close();
    });

    it('refuses to replay a GET as a request with a body', async () => {
      const target = await serve((_req, res) => res.end('{}'));
      const { service } = serviceFor(target.url, storedTrace({ requestMethod: 'GET', requestPath: 'sse' }));

      await expect(service.replay('trace-1')).rejects.toThrow(/recorded GET carried no body/);
      expect(target.received).toHaveLength(0);

      await target.close();
    });

    it('keeps the path and method on a recorded replay, so the new trace is comparable', async () => {
      const target = await serve((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{}');
      });
      const { service, recorded } = serviceFor(`${target.url}/mcp`, storedTrace({ requestPath: 'messages' }));

      await service.replay('trace-1', { record: true });

      expect(recorded[0]).toMatchObject({ requestPath: 'messages', requestMethod: 'POST' });

      await target.close();
    });
  });

  it('refuses a private target when private targets are not allowed', async () => {
    const target = await serve((_req, res) => res.end('{}'));
    const { service } = serviceFor(target.url, storedTrace(), { ALLOW_PRIVATE_TARGETS: 'false' });

    await expect(service.replay('trace-1')).rejects.toThrow('Blocked target address');
    expect(target.received).toHaveLength(0);

    await target.close();
  });
});

describe('containsPlaceholder', () => {
  it('finds the placeholder wherever it is', () => {
    expect(containsPlaceholder(PLACEHOLDER)).toBe(true);
    expect(containsPlaceholder({ a: { b: [{ c: PLACEHOLDER }] } })).toBe(true);
    expect(containsPlaceholder([1, 2, { token: PLACEHOLDER }])).toBe(true);
  });

  it('is false for a body that was never redacted', () => {
    expect(containsPlaceholder({ jsonrpc: '2.0', params: { name: 'search' } })).toBe(false);
    expect(containsPlaceholder(null)).toBe(false);
    expect(containsPlaceholder('a normal string')).toBe(false);
  });

  it('does not run away on a deeply nested body', () => {
    let deep: unknown = PLACEHOLDER;
    for (let i = 0; i < 200; i++) deep = { next: deep };

    expect(containsPlaceholder(deep)).toBe(false);
  });
});
