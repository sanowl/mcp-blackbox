import { PassThrough } from 'stream';
import { ExchangeLog } from './exchange-log';
import { Reporter } from './reporter';
import { record } from './recorder';

/**
 * The recorder against real streams: what matters here is that the bytes get
 * across untouched and that reporting is a side effect of that, never a
 * condition of it.
 */
function harness(options: { send?: typeof fetch } = {}) {
  const clientIn = new PassThrough();
  const serverIn = new PassThrough();
  const serverOut = new PassThrough();
  const clientOut = new PassThrough();

  const warnings: string[] = [];
  const posted: any[] = [];

  const send = options.send ??
    ((async (_url: any, init: any) => {
      posted.push(JSON.parse(init.body));
      return { ok: true, status: 201, statusText: 'Created' } as Response;
    }) as unknown as typeof fetch);

  const reporter = new Reporter({
    apiUrl: 'http://blackbox',
    targetId: 't-1',
    apiKey: null,
    sessionId: 'sess-1',
    warn: (message) => warnings.push(message),
    send,
  });

  record({ clientIn, serverIn, serverOut, clientOut }, new ExchangeLog(), reporter);

  const collected = { toServer: '', toClient: '' };
  serverIn.on('data', (chunk) => (collected.toServer += chunk));
  clientOut.on('data', (chunk) => (collected.toClient += chunk));

  return { clientIn, serverIn, serverOut, reporter, posted, warnings, collected };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

describe('record', () => {
  it('relays the client to the server byte for byte', async () => {
    const h = harness();
    // An id JSON round-tripping would ruin, on purpose.
    const line = '{"jsonrpc":"2.0","id":9007199254740993,"method":"tools/list","n":1.0}\n';

    h.clientIn.write(line);
    await settle();

    expect(h.collected.toServer).toBe(line);
  });

  it('relays the server to the client byte for byte', async () => {
    const h = harness();
    const line = '{"jsonrpc":"2.0","id":1,"result":{"text":"日本語"}}\n';

    h.serverOut.write(line);
    await settle();

    expect(h.collected.toClient).toBe(line);
  });

  it('relays a chunk that is only part of a message straight away', async () => {
    const h = harness();

    h.clientIn.write('{"jsonrpc":"2.0","id":1,');
    await settle();

    // The server sees it immediately; the recorder waits for the rest.
    expect(h.collected.toServer).toBe('{"jsonrpc":"2.0","id":1,');
    expect(h.posted).toHaveLength(0);
  });

  it('reports an exchange once both halves have crossed', async () => {
    const h = harness();

    h.clientIn.write('{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search"}}\n');
    await settle();
    h.serverOut.write('{"jsonrpc":"2.0","id":1,"result":{"content":[]}}\n');
    await settle();
    await h.reporter.flush();

    expect(h.posted).toHaveLength(1);
    expect(h.posted[0]).toMatchObject({
      status: 'ok',
      sessionId: 'sess-1',
      requestBody: { method: 'tools/call', id: 1 },
      responseBody: { result: { content: [] } },
    });
  });

  it('reports a failure as a failure', async () => {
    const h = harness();

    h.clientIn.write('{"jsonrpc":"2.0","id":2,"method":"tools/call"}\n');
    h.serverOut.write('{"jsonrpc":"2.0","id":2,"error":{"code":-32602,"message":"invalid params"}}\n');
    await settle();
    await h.reporter.flush();

    expect(h.posted[0]).toMatchObject({ status: 'error', errorDetail: 'invalid params (-32602)' });
  });

  it('does not report a line the server logged to stdout, but does relay it', async () => {
    const h = harness();

    h.serverOut.write('Listening on stdio\n');
    await settle();
    await h.reporter.flush();

    expect(h.collected.toClient).toBe('Listening on stdio\n');
    expect(h.posted).toHaveLength(0);
  });

  it('keeps relaying when blackbox is unreachable', async () => {
    const send = (async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    const h = harness({ send });

    h.clientIn.write('{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n');
    h.serverOut.write('{"jsonrpc":"2.0","id":1,"result":{}}\n');
    await settle();
    await h.reporter.flush();

    // The pipe is intact and the failure went to stderr, not to the stream.
    expect(h.collected.toServer).toContain('tools/list');
    expect(h.collected.toClient).toContain('result');
    expect(h.warnings.join(' ')).toContain('ECONNREFUSED');
    expect(h.reporter.summary()).toContain('1 failed to send');
  });

  it('closes the server stdin when the client goes away, so the server can exit', async () => {
    const h = harness();
    const closed = new Promise<void>((resolve) => h.serverIn.on('finish', () => resolve()));

    h.clientIn.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    h.clientIn.end();

    await expect(closed).resolves.toBeUndefined();
  });

  it('records the last message even when it arrives without a trailing newline', async () => {
    const h = harness();

    h.clientIn.write('{"jsonrpc":"2.0","method":"notifications/cancelled"}');
    h.clientIn.end();
    await settle();
    await h.reporter.flush();

    expect(h.posted).toHaveLength(1);
    expect(h.posted[0].requestBody).toMatchObject({ method: 'notifications/cancelled' });
  });
});

describe('Reporter', () => {
  const exchange = {
    requestBody: { id: 1 },
    responseBody: { id: 1 },
    status: 'ok' as const,
    latencyMs: 5,
    errorDetail: null,
    direction: 'to-server' as const,
  };

  function reporterWith(send: typeof fetch, maxInFlight?: number) {
    const warnings: string[] = [];
    const reporter = new Reporter({
      apiUrl: 'http://blackbox',
      targetId: 't-1',
      apiKey: 'k-1',
      sessionId: null,
      warn: (message) => warnings.push(message),
      send,
      maxInFlight,
    });
    return { reporter, warnings };
  }

  it('posts to the target it was given, with the key', async () => {
    const calls: any[] = [];
    const send = (async (url: any, init: any) => {
      calls.push({ url, init });
      return { ok: true, status: 201, statusText: 'Created' } as Response;
    }) as unknown as typeof fetch;

    const { reporter } = reporterWith(send);
    reporter.report(exchange);
    await reporter.flush();

    expect(calls[0].url).toBe('http://blackbox/targets/t-1/traces');
    expect(calls[0].init.headers['x-api-key']).toBe('k-1');
    expect(reporter.summary()).toContain('1 trace(s) recorded');
  });

  it('reports a refusal without throwing', async () => {
    const send = (async () => ({ ok: false, status: 401, statusText: 'Unauthorized' })) as unknown as typeof fetch;
    const { reporter, warnings } = reporterWith(send);

    reporter.report(exchange);
    await reporter.flush();

    expect(warnings.join(' ')).toContain('401');
    expect(reporter.summary()).toContain('1 failed to send');
  });

  it('drops rather than queueing without bound when the API cannot keep up', async () => {
    let release: () => void = () => undefined;
    const blocked = new Promise<void>((resolve) => (release = resolve));
    const send = (async () => {
      await blocked;
      return { ok: true, status: 201, statusText: 'Created' } as Response;
    }) as unknown as typeof fetch;

    const { reporter } = reporterWith(send, 2);
    for (let i = 0; i < 10; i++) reporter.report(exchange);

    release();
    await reporter.flush();

    expect(reporter.summary()).toContain('8 dropped under load');
  });

  it('gives up flushing rather than hanging on exit', async () => {
    const send = (() => new Promise(() => undefined)) as unknown as typeof fetch;
    const { reporter } = reporterWith(send);

    reporter.report(exchange);
    const started = Date.now();
    await reporter.flush(50);

    expect(Date.now() - started).toBeLessThan(2000);
  });
});
