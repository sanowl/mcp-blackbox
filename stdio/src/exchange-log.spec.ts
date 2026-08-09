import { ExchangeLog, errorIn, idOf } from './exchange-log';

function logAt(times: number[]): ExchangeLog {
  let tick = 0;
  return new ExchangeLog(() => times[Math.min(tick++, times.length - 1)] ?? 0);
}

const call = (id: number | string, name = 'search') => ({
  jsonrpc: '2.0',
  id,
  method: 'tools/call',
  params: { name },
});

describe('ExchangeLog', () => {
  it('pairs a request with its response', () => {
    const log = logAt([1000, 1250]);

    expect(log.accept(call(1), 'to-server')).toEqual([]);
    const [exchange] = log.accept({ jsonrpc: '2.0', id: 1, result: { ok: true } }, 'to-client');

    expect(exchange).toMatchObject({
      requestBody: call(1),
      responseBody: { jsonrpc: '2.0', id: 1, result: { ok: true } },
      status: 'ok',
      latencyMs: 250,
      direction: 'to-server',
    });
    expect(log.openCount).toBe(0);
  });

  it('matches on the id, not on arrival order', () => {
    const log = new ExchangeLog(() => 0);
    log.accept(call(1), 'to-server');
    log.accept(call(2), 'to-server');

    const [second] = log.accept({ jsonrpc: '2.0', id: 2, result: {} }, 'to-client');
    expect((second.requestBody as any).id).toBe(2);

    const [first] = log.accept({ jsonrpc: '2.0', id: 1, result: {} }, 'to-client');
    expect((first.requestBody as any).id).toBe(1);
  });

  it('treats a string id and a number id with the same digits as the same id', () => {
    // JSON-RPC allows either, and a server is entitled to answer 1 with "1".
    const log = new ExchangeLog(() => 0);
    log.accept(call(1), 'to-server');

    expect(log.accept({ jsonrpc: '2.0', id: '1', result: {} }, 'to-client')).toHaveLength(1);
  });

  it('records a notification immediately, since nothing will ever answer it', () => {
    const log = new ExchangeLog(() => 0);
    const [exchange] = log.accept({ jsonrpc: '2.0', method: 'notifications/initialized' }, 'to-server');

    expect(exchange).toMatchObject({ responseBody: null, status: 'ok', latencyMs: 0 });
    expect(log.openCount).toBe(0);
  });

  it('marks a JSON-RPC error envelope as a failure, with its code', () => {
    const log = new ExchangeLog(() => 0);
    log.accept(call(1), 'to-server');

    const [exchange] = log.accept(
      { jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'invalid params' } },
      'to-client',
    );

    expect(exchange.status).toBe('error');
    expect(exchange.errorDetail).toBe('invalid params (-32602)');
  });

  it('marks a tool that failed inside a clean result as a failure', () => {
    const log = new ExchangeLog(() => 0);
    log.accept(call(1), 'to-server');

    const [exchange] = log.accept({ jsonrpc: '2.0', id: 1, result: { isError: true } }, 'to-client');

    expect(exchange.status).toBe('error');
    expect(exchange.errorDetail).toBe('Tool reported isError');
  });

  describe('requests the server makes of the client', () => {
    it('pairs them too', () => {
      const log = logAt([500, 900]);

      log.accept({ jsonrpc: '2.0', id: 7, method: 'sampling/createMessage' }, 'to-client');
      const [exchange] = log.accept({ jsonrpc: '2.0', id: 7, result: { model: 'x' } }, 'to-server');

      expect(exchange).toMatchObject({ direction: 'to-client', latencyMs: 400, status: 'ok' });
    });

    it('keeps them apart from client requests using the same id', () => {
      const log = new ExchangeLog(() => 0);

      log.accept(call(1, 'client-side'), 'to-server');
      log.accept({ jsonrpc: '2.0', id: 1, method: 'roots/list' }, 'to-client');
      expect(log.openCount).toBe(2);

      const [answered] = log.accept({ jsonrpc: '2.0', id: 1, result: { roots: [] } }, 'to-server');
      expect((answered.requestBody as any).method).toBe('roots/list');
      expect(log.openCount).toBe(1);
    });
  });

  it('ignores a response to something it never saw asked', () => {
    const log = new ExchangeLog(() => 0);
    expect(log.accept({ jsonrpc: '2.0', id: 99, result: {} }, 'to-client')).toEqual([]);
  });

  it('ignores anything that is not a JSON-RPC object', () => {
    const log = new ExchangeLog(() => 0);
    expect(log.accept('a log line', 'to-server')).toEqual([]);
    expect(log.accept(null, 'to-server')).toEqual([]);
    expect(log.accept([{ jsonrpc: '2.0', id: 1, method: 'a' }], 'to-server')).toEqual([]);
  });

  it('closes the older request when an id is reused before it was answered', () => {
    const log = new ExchangeLog(() => 0);
    log.accept(call(1, 'first'), 'to-server');

    const [displaced] = log.accept(call(1, 'second'), 'to-server');

    expect(displaced.status).toBe('error');
    expect(displaced.errorDetail).toMatch(/reused/);
    expect((displaced.requestBody as any).params.name).toBe('first');
    expect(log.openCount).toBe(1);
  });

  describe('drain', () => {
    it('closes every open request as a failure, which is what a crash looks like', () => {
      const log = logAt([100, 100, 700]);
      log.accept(call(1), 'to-server');
      log.accept(call(2), 'to-server');

      const orphans = log.drain('Server exited (139) before answering');

      expect(orphans).toHaveLength(2);
      expect(orphans[0]).toMatchObject({
        status: 'error',
        responseBody: null,
        errorDetail: 'Server exited (139) before answering',
        latencyMs: 600,
      });
      expect(log.openCount).toBe(0);
    });

    it('has nothing to close when every call was answered', () => {
      const log = new ExchangeLog(() => 0);
      log.accept(call(1), 'to-server');
      log.accept({ jsonrpc: '2.0', id: 1, result: {} }, 'to-client');

      expect(log.drain('exited')).toEqual([]);
    });
  });

  it('never reports a negative latency, whatever the clock does', () => {
    const log = logAt([5000, 1000]);
    log.accept(call(1), 'to-server');

    const [exchange] = log.accept({ jsonrpc: '2.0', id: 1, result: {} }, 'to-client');
    expect(exchange.latencyMs).toBe(0);
  });
});

describe('errorIn', () => {
  it('reads an error envelope', () => {
    expect(errorIn({ error: { code: -1, message: 'boom' } })).toBe('boom (-1)');
    expect(errorIn({ error: { message: 'boom' } })).toBe('boom');
    expect(errorIn({ error: {} })).toBe('JSON-RPC error');
  });

  it('reads isError inside a result', () => {
    expect(errorIn({ result: { isError: true } })).toBe('Tool reported isError');
  });

  it('is null for a clean result', () => {
    expect(errorIn({ result: { content: [] } })).toBeNull();
    expect(errorIn({})).toBeNull();
    expect(errorIn({ result: { isError: false } })).toBeNull();
  });
});

describe('idOf', () => {
  it('normalises the forms JSON-RPC allows', () => {
    expect(idOf({ id: 'abc' })).toBe('abc');
    expect(idOf({ id: 42 })).toBe('42');
    expect(idOf({ id: null })).toBeNull();
    expect(idOf({})).toBeNull();
  });
});
