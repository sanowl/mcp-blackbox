import { classifyTrace } from './classify-trace';

describe('classifyTrace', () => {
  it('classifies a network-level failure as an error', () => {
    const result = classifyTrace({ httpStatus: null, responseBody: null, latencyMs: 10, requestError: 'Timed out' });
    expect(result).toEqual({ status: 'error', errorDetail: 'Timed out' });
  });

  it('classifies a non-2xx HTTP status as an error', () => {
    const result = classifyTrace({ httpStatus: 500, responseBody: 'oops', latencyMs: 10, requestError: null });
    expect(result).toEqual({ status: 'error', errorDetail: 'HTTP 500' });
  });

  it('classifies a 200 response with a JSON-RPC error envelope as an error', () => {
    const result = classifyTrace({
      httpStatus: 200,
      responseBody: { jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'Method not found' } },
      latencyMs: 10,
      requestError: null,
    });
    expect(result).toEqual({ status: 'error', errorDetail: 'Method not found' });
  });

  it('classifies a clean 2xx JSON-RPC result as ok', () => {
    const result = classifyTrace({
      httpStatus: 200,
      responseBody: { jsonrpc: '2.0', id: 1, result: { tools: [] } },
      latencyMs: 10,
      requestError: null,
    });
    expect(result).toEqual({ status: 'ok', errorDetail: null });
  });

  it('treats 201-299 as ok too, not just 200', () => {
    const result = classifyTrace({ httpStatus: 204, responseBody: null, latencyMs: 5, requestError: null });
    expect(result.status).toBe('ok');
  });
});
