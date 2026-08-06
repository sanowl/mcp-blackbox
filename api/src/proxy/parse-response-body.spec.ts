import { parseResponseBody } from './parse-response-body';

describe('parseResponseBody', () => {
  it('parses a plain JSON body', () => {
    const result = parseResponseBody('{"jsonrpc":"2.0","id":1,"result":{"tools":[]}}', 'application/json');
    expect(result).toEqual({ jsonrpc: '2.0', id: 1, result: { tools: [] } });
  });

  it('falls back to raw text when the JSON body does not parse', () => {
    const result = parseResponseBody('not json', 'application/json');
    expect(result).toBe('not json');
  });

  it('returns null for an empty JSON body', () => {
    expect(parseResponseBody('', 'application/json')).toBeNull();
  });

  it('unwraps a single SSE data event to the message itself', () => {
    const result = parseResponseBody('data: {"jsonrpc":"2.0","id":1,"result":{"ok":true}}\n\n', 'text/event-stream');
    expect(result).toEqual({ jsonrpc: '2.0', id: 1, result: { ok: true } });
  });

  it('collects multiple SSE data events into an array, in order', () => {
    const raw =
      'data: {"jsonrpc":"2.0","id":1,"result":{"step":1}}\n\n' +
      'data: {"jsonrpc":"2.0","id":2,"result":{"step":2}}\n\n';
    const result = parseResponseBody(raw, 'text/event-stream; charset=utf-8');
    expect(result).toEqual([
      { jsonrpc: '2.0', id: 1, result: { step: 1 } },
      { jsonrpc: '2.0', id: 2, result: { step: 2 } },
    ]);
  });

  it('keeps an unparseable SSE data line as a string instead of dropping it', () => {
    const result = parseResponseBody('data: not-json-either\n\n', 'text/event-stream');
    expect(result).toBe('not-json-either');
  });

  it('keeps the raw text for an SSE body with no data lines, instead of silently discarding it', () => {
    expect(parseResponseBody(': just a comment\n\n', 'text/event-stream')).toBe(': just a comment\n\n');
  });

  it('returns null only when the SSE body is truly empty', () => {
    expect(parseResponseBody('', 'text/event-stream')).toBeNull();
  });
});
