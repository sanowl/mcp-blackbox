import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { forwardRequest } from './forward-request';

async function drain(stream: ReadableStream<Uint8Array> | null): Promise<string> {
  if (!stream) return '';
  const reader = stream.getReader();
  const chunks: string[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(Buffer.from(value).toString('utf8'));
  }
  return chunks.join('');
}

describe('a target that stalls partway through its response', () => {
  const open: Server[] = [];

  afterEach(async () => {
    await Promise.all(open.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))));
  });

  function serve(handler: (res: any) => void): Promise<Server> {
    const server = createServer((_req, res) => handler(res));
    open.push(server);
    return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
  }

  const addressOf = (s: Server) => `http://127.0.0.1:${(s.address() as AddressInfo).port}`;

  it('gives up instead of holding the connection open forever', async () => {
    const server = await serve((res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('event: message\ndata: {"step":1}\n\n');
      // and then nothing, ever
    });

    const started = Date.now();
    const result = await forwardRequest(addressOf(server), 'POST', {}, Buffer.from('{"jsonrpc":"2.0"}'), 300);

    await expect(drain(result.bodyStream)).rejects.toBeDefined();
    expect(Date.now() - started).toBeLessThan(5000);
  }, 10000);

  it('still delivers a slow response that keeps making progress', async () => {
    const server = await serve((res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('event: message\ndata: {"step":1}\n\n');
      setTimeout(() => res.write('event: message\ndata: {"step":2}\n\n'), 150);
      setTimeout(() => res.end('event: message\ndata: {"step":3}\n\n'), 300);
    });

    const body = await drain((await forwardRequest(addressOf(server), 'POST', {}, Buffer.from('{}'), 400)).bodyStream);

    expect(body).toContain('"step":1');
    expect(body).toContain('"step":2');
    expect(body).toContain('"step":3');
  }, 10000);

  it('still returns a whole small response', async () => {
    const server = await serve((res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"jsonrpc":"2.0","id":1,"result":{}}');
    });

    const result = await forwardRequest(addressOf(server), 'POST', {}, Buffer.from('{}'), 300);
    expect(result.httpStatus).toBe(200);
    expect(await drain(result.bodyStream)).toBe('{"jsonrpc":"2.0","id":1,"result":{}}');
  }, 10000);
});
