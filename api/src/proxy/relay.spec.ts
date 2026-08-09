import * as http from 'http';
import { AddressInfo } from 'net';
import type { Request, Response } from 'express';
import { ProxyController } from './proxy.controller';
import { RecordTraceInput } from '../traces/traces.service';

/**
 * The relay itself, against a real HTTP server, with the two services it
 * depends on stubbed. Everything under it is unit tested; what this covers
 * is the part that was not testable at all before: the tee loop, the trace
 * recorded on each outcome, and the fact that what reaches the target is
 * what the client sent.
 */

interface TargetServer {
  url: string;
  received: { method: string; url: string; headers: http.IncomingHttpHeaders; body: string }[];
  close: () => Promise<void>;
}

async function serve(handler: (req: http.IncomingMessage, res: http.ServerResponse) => void): Promise<TargetServer> {
  const received: TargetServer['received'] = [];

  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      received.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body });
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

function fakeRequest(options: {
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
  subPath?: string;
  query?: string;
}): Request {
  const params: Record<string, string | undefined> = { targetId: 'target-1' };
  if (options.subPath !== undefined) params['0'] = options.subPath;

  return {
    headers: options.headers ?? {},
    // body-parser leaves an empty object behind when there was nothing to read
    body: options.body ?? {},
    params,
    originalUrl: `/t/target-1${options.subPath ? `/${options.subPath}` : ''}${options.query ?? ''}`,
  } as unknown as Request;
}

function fakeResponse() {
  const chunks: Buffer[] = [];
  const headers: Record<string, string> = {};
  const state = { statusCode: 0, ended: false, json: undefined as unknown };

  const res = {
    status(code: number) {
      state.statusCode = code;
      return this;
    },
    setHeader(name: string, value: string) {
      headers[name] = value;
    },
    write(chunk: Buffer) {
      chunks.push(Buffer.from(chunk));
      return true;
    },
    end() {
      state.ended = true;
    },
    json(payload: unknown) {
      state.json = payload;
      state.ended = true;
      return this;
    },
  } as unknown as Response;

  return { res, headers, state, text: () => Buffer.concat(chunks).toString('utf-8') };
}

function controllerFor(targetUrl: string, env: Record<string, string> = {}) {
  const recorded: RecordTraceInput[] = [];

  const targets = {
    findOneOrFail: async (id: string) => ({ id, name: 'target', targetUrl }),
  } as any;

  const traces = {
    record: async (input: RecordTraceInput) => {
      recorded.push(input);
      return input as any;
    },
  } as any;

  const config = {
    get: (key: string) => ({ ALLOW_PRIVATE_TARGETS: 'true', PROXY_TIMEOUT_MS: '2000', ...env })[key],
  } as any;

  return { controller: new ProxyController(targets, traces, config), recorded };
}

describe('the relay', () => {
  it('relays a JSON response and records both bodies', async () => {
    const target = await serve((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': 'sess-1' });
      res.end('{"jsonrpc":"2.0","id":1,"result":{"tools":[]}}');
    });
    const { controller, recorded } = controllerFor(target.url);
    const out = fakeResponse();

    await controller.post(
      'target-1',
      fakeRequest({
        headers: { 'content-type': 'application/json' },
        body: Buffer.from('{"jsonrpc":"2.0","id":1,"method":"tools/list"}'),
      }),
      out.res,
    );

    expect(out.state.statusCode).toBe(200);
    expect(out.text()).toBe('{"jsonrpc":"2.0","id":1,"result":{"tools":[]}}');
    expect(out.headers['mcp-session-id']).toBe('sess-1');

    expect(recorded).toHaveLength(1);
    expect(recorded[0].status).toBe('ok');
    expect(recorded[0].requestBody).toEqual({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(recorded[0].responseBody).toEqual({ jsonrpc: '2.0', id: 1, result: { tools: [] } });
    expect(recorded[0].sessionId).toBe('sess-1');

    await target.close();
  });

  it('sends the target the bytes the client sent, not a re-serialisation of them', async () => {
    const raw = '{"id":9007199254740993,"n":1.0,"s":"\\u00e9"}';
    const target = await serve((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{}');
    });
    const { controller } = controllerFor(target.url);

    await controller.post(
      'target-1',
      fakeRequest({ headers: { 'content-type': 'application/json' }, body: Buffer.from(raw) }),
      fakeResponse().res,
    );

    expect(target.received[0].body).toBe(raw);

    await target.close();
  });

  it('records no request body for a GET, rather than an empty object', async () => {
    const target = await serve((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
    const { controller, recorded } = controllerFor(target.url);

    await controller.get('target-1', fakeRequest({}), fakeResponse().res);

    expect(recorded[0].requestBody).toBeNull();
    expect(target.received[0].body).toBe('');

    await target.close();
  });

  it('records each frame of a streamed response with when it arrived', async () => {
    const target = await serve((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"step":1}}\n\n');
      setTimeout(() => res.write(': keepalive\n\n'), 15);
      setTimeout(() => res.end('data: {"jsonrpc":"2.0","id":2,"result":{"step":2}}\n\n'), 30);
    });
    const { controller, recorded } = controllerFor(target.url);
    const out = fakeResponse();

    await controller.post('target-1', fakeRequest({ body: Buffer.from('{}') }), out.res);

    const frames = recorded[0].frames ?? [];
    expect(frames).toHaveLength(2);
    expect(frames[0]).toMatchObject({ event: 'message', data: { jsonrpc: '2.0', id: 1, result: { step: 1 } } });
    expect(frames[1]).toMatchObject({ data: { jsonrpc: '2.0', id: 2, result: { step: 2 } } });
    expect(frames[1].atMs).toBeGreaterThanOrEqual(frames[0].atMs);
    expect(recorded[0].frameCount).toBe(2);
    expect(recorded[0].ttfbMs).toBeGreaterThanOrEqual(0);

    // and the caller still got the raw stream, byte for byte
    expect(out.text()).toContain('event: message');
    expect(out.text()).toContain('"step":2');

    await target.close();
  });

  it('leaves frames null for a response that was not a stream', async () => {
    const target = await serve((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"result":{}}');
    });
    const { controller, recorded } = controllerFor(target.url);

    await controller.post('target-1', fakeRequest({ body: Buffer.from('{}') }), fakeResponse().res);

    expect(recorded[0].frames).toBeNull();
    expect(recorded[0].frameCount).toBe(0);

    await target.close();
  });

  it('bounds stored frames while still reporting how many there were', async () => {
    const target = await serve((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      for (let i = 1; i <= 10; i++) res.write(`data: {"step":${i}}\n\n`);
      res.end();
    });
    const { controller, recorded } = controllerFor(target.url, { MAX_FRAMES_PER_TRACE: '4' });

    await controller.post('target-1', fakeRequest({ body: Buffer.from('{}') }), fakeResponse().res);

    expect(recorded[0].frameCount).toBe(10);
    expect(recorded[0].frames).toHaveLength(4);
    // both ends survive, which is the point of the cap keeping a head and a tail
    expect(recorded[0].frames?.[0]).toMatchObject({ data: { step: 1 } });
    expect(recorded[0].frames?.[3]).toMatchObject({ data: { step: 10 } });

    await target.close();
  });

  it('records a trace when the target dies mid-stream instead of losing the failure', async () => {
    const target = await serve((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('data: {"step":1}\n\n');
      setTimeout(() => res.socket?.destroy(), 20);
    });
    const { controller, recorded } = controllerFor(target.url);

    await controller.post('target-1', fakeRequest({ body: Buffer.from('{}') }), fakeResponse().res);

    expect(recorded).toHaveLength(1);
    expect(recorded[0].status).toBe('error');
    expect(recorded[0].errorDetail).toBeTruthy();
    // the frame that did arrive before the connection dropped is kept
    expect(recorded[0].frames).toHaveLength(1);

    await target.close();
  });

  it('records an error for a non-2xx and still relays the status', async () => {
    const target = await serve((_req, res) => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end('{"error":"boom"}');
    });
    const { controller, recorded } = controllerFor(target.url);
    const out = fakeResponse();

    await controller.post('target-1', fakeRequest({ body: Buffer.from('{}') }), out.res);

    expect(out.state.statusCode).toBe(500);
    expect(recorded[0].status).toBe('error');
    expect(recorded[0].errorDetail).toBe('HTTP 500');

    await target.close();
  });

  it('records an error trace and answers a JSON-RPC error when the target is unreachable', async () => {
    const target = await serve((_req, res) => res.end());
    const unreachable = target.url;
    await target.close();

    const { controller, recorded } = controllerFor(unreachable);
    const out = fakeResponse();

    await controller.post('target-1', fakeRequest({ body: Buffer.from('{}') }), out.res);

    expect(recorded[0].status).toBe('error');
    expect(out.state.json).toMatchObject({ jsonrpc: '2.0', error: { code: -32000 } });
  });

  describe('sub paths', () => {
    it('proxies a path under the target and carries the query string', async () => {
      const target = await serve((_req, res) => {
        res.writeHead(202, { 'Content-Type': 'application/json' });
        res.end('{}');
      });
      const { controller } = controllerFor(`${target.url}/mcp`);

      await controller.post(
        'target-1',
        fakeRequest({ body: Buffer.from('{}'), subPath: 'messages', query: '?sessionId=abc' }),
        fakeResponse().res,
      );

      expect(target.received[0].url).toBe('/mcp/messages?sessionId=abc');

      await target.close();
    });

    it('records which path and method the call used, so it can be told apart later', async () => {
      const target = await serve((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{}');
      });
      const { controller, recorded } = controllerFor(`${target.url}/mcp`);

      await controller.post(
        'target-1',
        fakeRequest({ body: Buffer.from('{}'), subPath: 'messages', query: '?sessionId=abc' }),
        fakeResponse().res,
      );
      await controller.get('target-1', fakeRequest({ subPath: 'sse' }), fakeResponse().res);
      await controller.post('target-1', fakeRequest({ body: Buffer.from('{}') }), fakeResponse().res);

      expect(recorded.map((r) => [r.requestMethod, r.requestPath])).toEqual([
        ['POST', 'messages'],
        ['GET', 'sse'],
        // the target itself, rather than a path under it
        ['POST', null],
      ]);

      await target.close();
    });

    it('does not keep the query string, which redaction never sees', async () => {
      const target = await serve((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{}');
      });
      const { controller, recorded } = controllerFor(target.url);

      await controller.post(
        'target-1',
        fakeRequest({ body: Buffer.from('{}'), subPath: 'messages', query: '?api_key=super-secret' }),
        fakeResponse().res,
      );

      // it reached the target, because the caller sent it
      expect(target.received[0].url).toContain('api_key=super-secret');
      // and it is not in the trace
      expect(JSON.stringify(recorded[0])).not.toContain('super-secret');

      await target.close();
    });

    it('proxies the GET that opens a legacy SSE stream', async () => {
      const target = await serve((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end('data: {"jsonrpc":"2.0","method":"notifications/ready"}\n\n');
      });
      const { controller, recorded } = controllerFor(target.url);

      await controller.get('target-1', fakeRequest({ subPath: 'sse' }), fakeResponse().res);

      expect(target.received[0].url).toBe('/sse');
      expect(recorded[0].frameCount).toBe(1);

      await target.close();
    });

    it('refuses a path that tries to climb out of the target', async () => {
      const target = await serve((_req, res) => res.end('{}'));
      const { controller } = controllerFor(`${target.url}/mcp`);

      await expect(
        controller.post('target-1', fakeRequest({ body: Buffer.from('{}'), subPath: '../admin' }), fakeResponse().res),
      ).rejects.toMatchObject({ status: 400 });

      expect(target.received).toHaveLength(0);

      await target.close();
    });
  });

  describe('headers', () => {
    it('forwards an opted-in header and drops one that was not opted in', async () => {
      const target = await serve((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{}');
      });
      const { controller } = controllerFor(target.url, { FORWARD_HEADERS: 'x-api-key' });

      await controller.post(
        'target-1',
        fakeRequest({
          headers: { 'content-type': 'application/json', 'x-api-key': 'k-1', 'x-secret': 'nope' },
          body: Buffer.from('{}'),
        }),
        fakeResponse().res,
      );

      expect(target.received[0].headers['x-api-key']).toBe('k-1');
      expect(target.received[0].headers['x-secret']).toBeUndefined();

      await target.close();
    });
  });

  describe('the private target guard', () => {
    it('refuses a loopback target when private targets are not allowed', async () => {
      const target = await serve((_req, res) => res.end('{}'));
      const { controller } = controllerFor(target.url, { ALLOW_PRIVATE_TARGETS: 'false' });

      await expect(
        controller.post('target-1', fakeRequest({ body: Buffer.from('{}') }), fakeResponse().res),
      ).rejects.toMatchObject({ status: 403 });

      expect(target.received).toHaveLength(0);

      await target.close();
    });
  });
});
