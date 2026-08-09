import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { forwardRequest } from './forward-request';

function listen(handler: (url: string, respond: (status: number, headers: Record<string, string>, body?: string) => void) => void): Promise<Server> {
  const server = createServer((req, res) => {
    handler(req.url ?? '/', (status, headers, body) => {
      res.writeHead(status, headers);
      res.end(body ?? '');
    });
  });

  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function addressOf(server: Server): string {
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

describe('redirects out of a forwarded request', () => {
  let internal: Server;
  let internalHits: number;

  beforeEach(async () => {
    internalHits = 0;
    internal = await listen((_url, respond) => {
      internalHits += 1;
      respond(200, { 'content-type': 'application/json' }, JSON.stringify({ secret: 'internal-only-credentials' }));
    });
  });

  afterEach(async () => {
    await close(internal);
  });

  it('does not silently follow a redirect into another host', async () => {
    const redirector = await listen((_url, respond) => {
      respond(302, { location: `${addressOf(internal)}/latest/meta-data/` });
    });

    try {
      const result = await forwardRequest(addressOf(redirector), 'POST', {}, Buffer.from('{"jsonrpc":"2.0"}'), 5000);

      const body = result.bodyStream ? await new Response(result.bodyStream).text() : '';

      expect(internalHits).toBe(0);
      expect(body).not.toContain('internal-only-credentials');
    } finally {
      await close(redirector);
    }
  });

  it('relays the redirect to the caller instead of resolving it', async () => {
    const location = `${addressOf(internal)}/latest/meta-data/`;
    const redirector = await listen((_url, respond) => {
      respond(302, { location });
    });

    try {
      const result = await forwardRequest(addressOf(redirector), 'POST', {}, Buffer.from('{"jsonrpc":"2.0"}'), 5000);

      expect(result.httpStatus).toBe(302);
      expect(result.responseHeaders.location).toBe(location);
    } finally {
      await close(redirector);
    }
  });
});
