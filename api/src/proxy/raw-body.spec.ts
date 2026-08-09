import { asCapturedBuffer, decodeCapturedBody } from './raw-body';

describe('asCapturedBuffer', () => {
  it('keeps a buffer that has bytes in it', () => {
    const raw = Buffer.from('{"a":1}');
    expect(asCapturedBuffer(raw)).toBe(raw);
  });

  it('treats the empty object body-parser leaves behind as no body', () => {
    expect(asCapturedBuffer({})).toBeNull();
  });

  it('treats an empty buffer as no body', () => {
    expect(asCapturedBuffer(Buffer.alloc(0))).toBeNull();
  });

  it('treats anything else as no body', () => {
    expect(asCapturedBuffer(undefined)).toBeNull();
    expect(asCapturedBuffer(null)).toBeNull();
    expect(asCapturedBuffer('{"a":1}')).toBeNull();
    expect(asCapturedBuffer({ jsonrpc: '2.0' })).toBeNull();
  });
});

describe('decodeCapturedBody', () => {
  it('parses JSON', () => {
    expect(decodeCapturedBody(Buffer.from('{"jsonrpc":"2.0","id":1}'))).toEqual({ jsonrpc: '2.0', id: 1 });
  });

  it('parses a batch', () => {
    expect(decodeCapturedBody(Buffer.from('[{"id":1},{"id":2}]'))).toEqual([{ id: 1 }, { id: 2 }]);
  });

  it('keeps malformed JSON as text rather than losing the evidence', () => {
    expect(decodeCapturedBody(Buffer.from('{"jsonrpc":'))).toBe('{"jsonrpc":');
  });

  it('is null when there was no body', () => {
    expect(decodeCapturedBody(null)).toBeNull();
    expect(decodeCapturedBody(Buffer.alloc(0))).toBeNull();
  });

  it('keeps whitespace-only bytes as they were', () => {
    expect(decodeCapturedBody(Buffer.from('  '))).toBe('  ');
  });

  it('decodes multi-byte characters split across the buffer correctly', () => {
    const raw = Buffer.from('{"tool":"日本語"}', 'utf-8');
    expect(decodeCapturedBody(raw)).toEqual({ tool: '日本語' });
  });
});
