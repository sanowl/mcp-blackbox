import { LineFrameReader } from './line-frames';

function read(chunks: string[]): { raw: string; parsed: boolean; value: unknown }[] {
  const reader = new LineFrameReader();
  const out = [...chunks.flatMap((chunk) => reader.push(Buffer.from(chunk, 'utf-8'))), ...reader.flush()];
  return out;
}

describe('LineFrameReader', () => {
  it('reads one message per line', () => {
    const messages = read(['{"id":1}\n{"id":2}\n']);
    expect(messages.map((m) => m.value)).toEqual([{ id: 1 }, { id: 2 }]);
  });

  it('reassembles a message split across chunks', () => {
    const messages = read(['{"jsonrpc":"2.0"', ',"id":1,"method":"tools/list"}', '\n']);
    expect(messages).toHaveLength(1);
    expect(messages[0].value).toEqual({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  });

  it('holds a line back until its newline arrives', () => {
    const reader = new LineFrameReader();
    expect(reader.push(Buffer.from('{"id":1}'))).toEqual([]);
    expect(reader.push(Buffer.from('\n')).map((m) => m.value)).toEqual([{ id: 1 }]);
  });

  it('handles CRLF, which a server on Windows will send', () => {
    const messages = read(['{"id":1}\r\n{"id":2}\r\n']);
    expect(messages.map((m) => m.value)).toEqual([{ id: 1 }, { id: 2 }]);
  });

  it('ignores blank lines', () => {
    expect(read(['\n\n{"id":1}\n\n'])).toHaveLength(1);
  });

  it('reassembles a multi-byte character split across chunks', () => {
    const bytes = Buffer.from('{"text":"日本語"}\n', 'utf-8');
    const reader = new LineFrameReader();
    const messages = [
      ...reader.push(bytes.subarray(0, 12)),
      ...reader.push(bytes.subarray(12, 14)),
      ...reader.push(bytes.subarray(14)),
      ...reader.flush(),
    ];

    expect(messages.map((m) => m.value)).toEqual([{ text: '日本語' }]);
  });

  it('keeps a line that is not JSON, rather than swallowing it', () => {
    // A server logging to stdout instead of stderr is breaking the protocol,
    // which is worth a record.
    const messages = read(['Listening on stdio\n{"id":1}\n']);

    expect(messages[0]).toMatchObject({ raw: 'Listening on stdio', parsed: false });
    expect(messages[1]).toMatchObject({ parsed: true });
  });

  it('returns a final line with no trailing newline', () => {
    expect(read(['{"id":1}']).map((m) => m.value)).toEqual([{ id: 1 }]);
  });

  it('returns nothing for an empty stream', () => {
    expect(read([])).toEqual([]);
    expect(read([''])).toEqual([]);
  });

  it('handles a partial line left by a server that was killed', () => {
    const messages = read(['{"id":1,"method":"too']);
    expect(messages).toHaveLength(1);
    expect(messages[0].parsed).toBe(false);
    expect(messages[0].raw).toBe('{"id":1,"method":"too');
  });
});
