import * as http from 'http';
import { forwardToTarget } from './forward-request';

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

describe('forwardToTarget', () => {
  it('reports the status and body for a successful response', async () => {
    const { url, close } = await listen((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools: [] } }));
    });

    const result = await forwardToTarget(url, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, 2000);

    expect(result.httpStatus).toBe(200);
    expect(result.responseBody).toEqual({ jsonrpc: '2.0', id: 1, result: { tools: [] } });
    expect(result.requestError).toBeNull();
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);

    await close();
  });

  it('passes through a non-JSON body as plain text', async () => {
    const { url, close } = await listen((_req, res) => {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('internal error');
    });

    const result = await forwardToTarget(url, {}, 2000);

    expect(result.httpStatus).toBe(500);
    expect(result.responseBody).toBe('internal error');
    expect(result.requestError).toBeNull();

    await close();
  });

  it('reports a request error and times out when the target never responds', async () => {
    const { url, close } = await listen(() => {
      // Deliberately never respond.
    });

    const result = await forwardToTarget(url, {}, 200);

    expect(result.httpStatus).toBeNull();
    expect(result.requestError).toBe('Timed out');

    await close();
  });

  it('reports a request error when the connection is refused', async () => {
    const result = await forwardToTarget('http://127.0.0.1:1', {}, 500);

    expect(result.httpStatus).toBeNull();
    expect(result.requestError).toBeTruthy();
  });
});
