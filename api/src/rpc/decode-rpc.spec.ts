import { decodeRequest, decodeResponse, normalizeId, toRpcMessages } from './decode-rpc';

describe('decodeRequest', () => {
  it('pulls method and id off a single call', () => {
    expect(decodeRequest({ jsonrpc: '2.0', id: 7, method: 'tools/list' })).toEqual({
      method: 'tools/list',
      id: '7',
      toolName: null,
      isNotification: false,
      batchSize: 1,
    });
  });

  it('pulls the tool name out of tools/call params', () => {
    const facts = decodeRequest({ jsonrpc: '2.0', id: 'a', method: 'tools/call', params: { name: 'search_docs' } });
    expect(facts.toolName).toBe('search_docs');
  });

  it('only treats tools/call as carrying a tool name', () => {
    const facts = decodeRequest({ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { name: 'not-a-tool' } });
    expect(facts.toolName).toBeNull();
  });

  it('ignores a params.name that is not a string', () => {
    const facts = decodeRequest({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 42 } });
    expect(facts.toolName).toBeNull();
  });

  it('recognises a notification by its missing id', () => {
    const facts = decodeRequest({ jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(facts.isNotification).toBe(true);
    expect(facts.id).toBeNull();
  });

  it('does not call a response without a method a notification', () => {
    expect(decodeRequest({ jsonrpc: '2.0', result: {} }).isNotification).toBe(false);
  });

  it('reports batch size and reads facts off the first entry', () => {
    const facts = decodeRequest([
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      { jsonrpc: '2.0', id: 2, method: 'resources/list' },
    ]);
    expect(facts.batchSize).toBe(2);
    expect(facts.method).toBe('tools/list');
  });

  it('survives a body that is not an envelope at all', () => {
    expect(decodeRequest('not json').batchSize).toBe(0);
    expect(decodeRequest(null).method).toBeNull();
    expect(decodeRequest(undefined).method).toBeNull();
    expect(decodeRequest([]).batchSize).toBe(0);
  });
});

describe('decodeResponse', () => {
  it('extracts a JSON-RPC error envelope', () => {
    const facts = decodeResponse({ jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'Method not found' } });
    expect(facts.errorCode).toBe(-32601);
    expect(facts.errorMessage).toBe('Method not found');
  });

  it('finds an error inside a batch', () => {
    const facts = decodeResponse([
      { jsonrpc: '2.0', id: 1, result: {} },
      { jsonrpc: '2.0', id: 2, error: { code: -32602, message: 'Invalid params' } },
    ]);
    expect(facts.errorCode).toBe(-32602);
  });

  it('flags a tool that failed inside a successful envelope', () => {
    const facts = decodeResponse({
      jsonrpc: '2.0',
      id: 1,
      result: { isError: true, content: [{ type: 'text', text: 'upstream 500' }] },
    });
    expect(facts.toolFailed).toBe(true);
    expect(facts.errorCode).toBeNull();
  });

  it('leaves a clean result alone', () => {
    expect(decodeResponse({ jsonrpc: '2.0', id: 1, result: { tools: [] } })).toEqual({
      errorCode: null,
      errorMessage: null,
      toolFailed: false,
    });
  });

  it('survives a non-envelope body', () => {
    expect(decodeResponse('plain text').toolFailed).toBe(false);
    expect(decodeResponse(null).errorCode).toBeNull();
  });
});

describe('toRpcMessages', () => {
  it('normalises single messages, batches, and junk', () => {
    expect(toRpcMessages({ a: 1 })).toHaveLength(1);
    expect(toRpcMessages([{ a: 1 }, { b: 2 }])).toHaveLength(2);
    expect(toRpcMessages([{ a: 1 }, 'junk', null])).toHaveLength(1);
    expect(toRpcMessages('nope')).toHaveLength(0);
  });
});

describe('normalizeId', () => {
  it('accepts the id types JSON-RPC allows and rejects the rest', () => {
    expect(normalizeId('abc')).toBe('abc');
    expect(normalizeId(7)).toBe('7');
    expect(normalizeId(null)).toBeNull();
    expect(normalizeId({ nested: true })).toBeNull();
  });
});
