import { classifyTrace } from './classify-trace';

describe('classifyTrace', () => {
  it('classifies a network-level failure as an error', () => {
    const result = classifyTrace({ httpStatus: null, responseBody: null, requestError: 'Timed out' });
    expect(result).toEqual({ status: 'error', errorDetail: 'Timed out' });
  });

  it('classifies a non-2xx HTTP status as an error', () => {
    const result = classifyTrace({ httpStatus: 500, responseBody: 'oops', requestError: null });
    expect(result).toEqual({ status: 'error', errorDetail: 'HTTP 500' });
  });

  it('classifies a 200 response with a JSON-RPC error envelope as an error', () => {
    const result = classifyTrace({
      httpStatus: 200,
      responseBody: { jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'Method not found' } },
      requestError: null,
    });
    expect(result).toEqual({ status: 'error', errorDetail: 'Method not found' });
  });

  it('classifies a clean 2xx JSON-RPC result as ok', () => {
    const result = classifyTrace({
      httpStatus: 200,
      responseBody: { jsonrpc: '2.0', id: 1, result: { tools: [] } },
      requestError: null,
    });
    expect(result).toEqual({ status: 'ok', errorDetail: null });
  });

  it('treats 201-299 as ok too, not just 200', () => {
    const result = classifyTrace({ httpStatus: 204, responseBody: null, requestError: null });
    expect(result.status).toBe('ok');
  });

  it('treats a multi-message SSE array response as ok when none of the messages carry an error', () => {
    const result = classifyTrace({
      httpStatus: 200,
      responseBody: [{ result: { step: 1 } }, { result: { step: 2 } }],
      requestError: null,
    });
    expect(result.status).toBe('ok');
  });
});
