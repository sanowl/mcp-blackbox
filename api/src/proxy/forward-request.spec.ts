import * as http from 'http';
import { buildForwardHeaders, forwardRequest } from './forward-request';

function listen(handler: http.RequestListener): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((res) => server.close(() => res())),
      });
    });
  });
}

function body(value: unknown): Buffer {
  return Buffer.from(JSON.stringify(value), 'utf-8');
}

async function drain(stream: ReadableStream<Uint8Array> | null): Promise<string> {
  if (!stream) return '';
  const reader = stream.getReader();
  const chunks: Buffer[] = [];
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf-8');
}

describe('buildForwardHeaders', () => {
  it('always sets content-type and a default Accept that offers both formats', () => {
    const headers = buildForwardHeaders({});
    expect(headers['content-type']).toBe('application/json');
    expect(headers['accept']).toBe('application/json, text/event-stream');
  });

  it('passes through authorization, mcp-session-id, and mcp-protocol-version', () => {
    const headers = buildForwardHeaders({
      authorization: 'Bearer secret-token',
      'mcp-session-id': 'sess-123',
      'mcp-protocol-version': '2025-06-18',
    });
    expect(headers['authorization']).toBe('Bearer secret-token');
    expect(headers['mcp-session-id']).toBe('sess-123');
    expect(headers['mcp-protocol-version']).toBe('2025-06-18');
  });

  it('never lets an inbound Accept strip the dual-format requirement — even a generic */*', () => {
    const headers = buildForwardHeaders({ accept: '*/*' });
    expect(headers['accept']).toBe('application/json, text/event-stream');
  });

  it('ignores headers outside the forwarded set', () => {
    const headers = buildForwardHeaders({ 'x-random-header': 'nope' });
    expect(headers['x-random-header']).toBeUndefined();
  });

  it("keeps the caller's own content-type, charset and all", () => {
    const headers = buildForwardHeaders({ 'content-type': 'application/json; charset=utf-8' });
    expect(headers['content-type']).toBe('application/json; charset=utf-8');
  });

  it('forwards the extra headers a deployment opted into', () => {
    const headers = buildForwardHeaders(
      { 'x-api-key': 'k-123', 'x-tenant': 'acme', 'x-not-allowed': 'nope' },
      { extraHeaders: ['x-api-key', 'x-tenant'] },
    );
    expect(headers['x-api-key']).toBe('k-123');
    expect(headers['x-tenant']).toBe('acme');
    expect(headers['x-not-allowed']).toBeUndefined();
  });

  it('leaves an opted-in header out when the caller did not send it', () => {
    const headers = buildForwardHeaders({}, { extraHeaders: ['x-api-key'] });
    expect('x-api-key' in headers).toBe(false);
  });

  it('joins a repeated header rather than dropping it', () => {
    const headers = buildForwardHeaders({ 'x-trace': ['a', 'b'] }, { extraHeaders: ['x-trace'] });
    expect(headers['x-trace']).toBe('a, b');
  });
});

describe('forwardRequest', () => {
  it('sends auth and a dual-format Accept, and reports status, headers, and a readable body', async () => {
    let seenAuth: string | undefined;
    let seenAccept: string | undefined;
    const { url, close } = await listen((req, res) => {
      seenAuth = req.headers['authorization'];
      seenAccept = req.headers['accept'];
      res.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': 'sess-abc' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools: [] } }));
    });

    const headers = buildForwardHeaders({ authorization: 'Bearer tok' });
    const result = await forwardRequest(url, 'POST', headers, body({ jsonrpc: '2.0', id: 1, method: 'tools/list' }), 2000);

    expect(seenAuth).toBe('Bearer tok');
    expect(seenAccept).toBe('application/json, text/event-stream');
    expect(result.httpStatus).toBe(200);
    expect(result.responseHeaders['mcp-session-id']).toBe('sess-abc');
    expect(await drain(result.bodyStream)).toContain('"result"');

    await close();
  });

  it('satisfies a picky server that 406s any request not offering both Accept formats', async () => {
    const { url, close } = await listen((req, res) => {
      const accept = req.headers['accept'] || '';
      if (!accept.includes('application/json') || !accept.includes('text/event-stream')) {
        res.writeHead(406);
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }));
    });

    const result = await forwardRequest(url, 'POST', buildForwardHeaders({}), body({}), 2000);
    expect(result.httpStatus).toBe(200);

    await close();
  });

  it('relays a multi-event SSE response as a stream rather than buffering it into one JSON.parse', async () => {
    const { url, close } = await listen((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('data: {"jsonrpc":"2.0","id":1,"result":{"step":1}}\n\n');
      setTimeout(() => {
        res.write('data: {"jsonrpc":"2.0","id":2,"result":{"step":2}}\n\n');
        res.end();
      }, 20);
    });

    const result = await forwardRequest(url, 'POST', buildForwardHeaders({}), body({}), 2000);
    const text = await drain(result.bodyStream);

    expect(result.responseHeaders['content-type']).toContain('text/event-stream');
    expect(text).toContain('"step":1');
    expect(text).toContain('"step":2');

    await close();
  });

  it('sends no body on GET', async () => {
    let sawBody = '';
    const { url, close } = await listen((req, res) => {
      req.on('data', (c) => (sawBody += c));
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      });
    });

    const result = await forwardRequest(url, 'GET', buildForwardHeaders({}), null, 2000);
    expect(result.httpStatus).toBe(200);
    expect(sawBody).toBe('');

    await close();
  });

  it('forwards the exact bytes it was given, which a JSON round trip would not', async () => {
    // Every one of these survives being forwarded as bytes and is
    // destroyed by JSON.parse followed by JSON.stringify: the id loses
    // precision, 1.0 becomes 1, the duplicate key collapses, and the
    // escape is rewritten as a literal.
    const raw = '{"id":9007199254740993,"n":1.0,"dup":1,"dup":2,"s":"\\u00e9"}';
    let received = '';

    const { url, close } = await listen((req, res) => {
      req.on('data', (chunk) => (received += chunk));
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{}');
      });
    });

    await forwardRequest(url, 'POST', buildForwardHeaders({}), Buffer.from(raw, 'utf-8'), 2000);

    expect(received).toBe(raw);
    expect(received).not.toBe(JSON.stringify(JSON.parse(raw)));

    await close();
  });

  it('sends the caller content-type through to the target', async () => {
    let seen: string | undefined;
    const { url, close } = await listen((req, res) => {
      seen = req.headers['content-type'];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{}');
    });

    const headers = buildForwardHeaders({ 'content-type': 'application/json; charset=utf-8' });
    await forwardRequest(url, 'POST', headers, Buffer.from('{}'), 2000);

    expect(seen).toBe('application/json; charset=utf-8');

    await close();
  });

  it('sends no body on a POST that arrived without one', async () => {
    let sawBody = '';
    const { url, close } = await listen((req, res) => {
      req.on('data', (c) => (sawBody += c));
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{}');
      });
    });

    const result = await forwardRequest(url, 'POST', buildForwardHeaders({}), null, 2000);

    expect(result.httpStatus).toBe(200);
    expect(sawBody).toBe('');

    await close();
  });

  it('reports a request error and times out when the target never responds', async () => {
    const { url, close } = await listen(() => {
      // never respond
    });

    const result = await forwardRequest(url, 'POST', buildForwardHeaders({}), body({}), 150);
    expect(result.requestError).toBe('Timed out');
    expect(result.bodyStream).toBeNull();

    await close();
  });
});
