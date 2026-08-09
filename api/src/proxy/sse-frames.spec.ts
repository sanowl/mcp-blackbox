import { SseFrame, SseFrameReader, capFrames, toStoredFrame } from './sse-frames';

function readerAt(times: number[]): { reader: SseFrameReader; clock: () => number } {
  let tick = 0;
  const clock = () => times[Math.min(tick++, times.length - 1)] ?? 0;
  return { reader: new SseFrameReader(clock), clock };
}

function readAll(chunks: string[], times: number[] = [0]): SseFrame[] {
  const { reader } = readerAt(times);
  const frames: SseFrame[] = [];
  for (const chunk of chunks) frames.push(...reader.push(Buffer.from(chunk, 'utf-8')));
  frames.push(...reader.flush());
  return frames;
}

describe('SseFrameReader', () => {
  it('reads a single frame', () => {
    const frames = readAll(['data: {"id":1}\n\n']);
    expect(frames).toHaveLength(1);
    expect(frames[0].data).toBe('{"id":1}');
  });

  it('reads several frames out of one chunk', () => {
    const frames = readAll(['data: one\n\ndata: two\n\ndata: three\n\n']);
    expect(frames.map((f) => f.data)).toEqual(['one', 'two', 'three']);
  });

  it('captures the event name and the id', () => {
    const frames = readAll(['event: message\nid: 42\ndata: hello\n\n']);
    expect(frames[0]).toMatchObject({ event: 'message', id: '42', data: 'hello' });
  });

  it('leaves event and id null when the server sent neither', () => {
    const frames = readAll(['data: hello\n\n']);
    expect(frames[0].event).toBeNull();
    expect(frames[0].id).toBeNull();
  });

  it('joins multi-line data with newlines, as the spec requires', () => {
    const frames = readAll(['data: line one\ndata: line two\n\n']);
    expect(frames[0].data).toBe('line one\nline two');
  });

  it('strips exactly one space after the colon and no more', () => {
    const frames = readAll(['data:  two spaces\n\n']);
    expect(frames[0].data).toBe(' two spaces');
  });

  it('accepts a field with no space after the colon', () => {
    const frames = readAll(['data:tight\n\n']);
    expect(frames[0].data).toBe('tight');
  });

  it('keeps a data value that contains colons', () => {
    const frames = readAll(['data: {"url":"https://example.com:8931/mcp"}\n\n']);
    expect(frames[0].data).toBe('{"url":"https://example.com:8931/mcp"}');
  });

  it('skips comment-only heartbeats so they cannot fill a trace', () => {
    const frames = readAll([': ping\n\n', 'data: real\n\n', ':\n\n']);
    expect(frames.map((f) => f.data)).toEqual(['real']);
  });

  it('skips a frame that carries no data at all', () => {
    const frames = readAll(['id: 7\n\n', 'event: named-but-empty\n\n']);
    expect(frames).toHaveLength(0);
  });

  it('reassembles a frame split across chunks', () => {
    const frames = readAll(['data: {"jsonrpc"', ':"2.0","id"', ':1}\n', '\n']);
    expect(frames.map((f) => f.data)).toEqual(['{"jsonrpc":"2.0","id":1}']);
  });

  it('reassembles when the split lands between the two newlines of the boundary', () => {
    const frames = readAll(['data: one\n', '\ndata: two\n\n']);
    expect(frames.map((f) => f.data)).toEqual(['one', 'two']);
  });

  it('handles CRLF line endings', () => {
    const frames = readAll(['event: message\r\ndata: hello\r\n\r\n']);
    expect(frames[0]).toMatchObject({ event: 'message', data: 'hello' });
  });

  it('handles a CRLF split down the middle by a chunk boundary', () => {
    const frames = readAll(['data: one\r', '\n\r', '\ndata: two\r\n\r\n']);
    expect(frames.map((f) => f.data)).toEqual(['one', 'two']);
  });

  it('handles bare CR line endings', () => {
    const frames = readAll(['data: one\r\rdata: two\r\r']);
    expect(frames.map((f) => f.data)).toEqual(['one', 'two']);
  });

  it('reassembles a multi-byte character split across chunks', () => {
    const utf8 = Buffer.from('data: 日本語\n\n', 'utf-8');
    const { reader } = readerAt([0]);

    const frames = [
      ...reader.push(utf8.subarray(0, 8)),
      ...reader.push(utf8.subarray(8, 10)),
      ...reader.push(utf8.subarray(10)),
      ...reader.flush(),
    ];

    expect(frames.map((f) => f.data)).toEqual(['日本語']);
  });

  it('keeps an unterminated final frame, which is what a dying server sends', () => {
    const frames = readAll(['data: complete\n\ndata: cut off']);
    expect(frames.map((f) => f.data)).toEqual(['complete', 'cut off']);
  });

  it('yields nothing for an empty stream', () => {
    expect(readAll([])).toEqual([]);
    expect(readAll([''])).toEqual([]);
    expect(readAll(['\n\n'])).toEqual([]);
  });

  it('stamps each frame with when it arrived', () => {
    const frames = readAll(['data: one\n\n', 'data: two\n\n', 'data: three\n\n'], [12, 340, 900]);
    expect(frames.map((f) => f.atMs)).toEqual([12, 340, 900]);
  });

  it('stamps frames that arrived in the same chunk with the same read', () => {
    const frames = readAll(['data: one\n\ndata: two\n\n'], [50, 51]);
    expect(frames.map((f) => f.atMs)).toEqual([50, 51]);
  });
});

describe('capFrames', () => {
  const frames = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

  it('keeps everything when the cap is not binding', () => {
    expect(capFrames(frames, 10)).toEqual(frames);
    expect(capFrames(frames, 99)).toEqual(frames);
  });

  it('keeps nothing when frames are turned off', () => {
    expect(capFrames(frames, 0)).toEqual([]);
    expect(capFrames(frames, -1)).toEqual([]);
  });

  it('keeps both ends of the stream, not just the start', () => {
    expect(capFrames(frames, 4)).toEqual([1, 2, 9, 10]);
  });

  it('gives the odd frame to the head', () => {
    expect(capFrames(frames, 5)).toEqual([1, 2, 3, 9, 10]);
  });

  it('keeps the first frame when there is only room for one', () => {
    expect(capFrames(frames, 1)).toEqual([1]);
  });

  it('never returns more than the cap', () => {
    for (const max of [1, 2, 3, 7, 9]) {
      expect(capFrames(frames, max)).toHaveLength(max);
    }
  });

  it('does not overlap head and tail when they would meet', () => {
    expect(capFrames([1, 2, 3], 2)).toEqual([1, 3]);
    expect(new Set(capFrames(frames, 9)).size).toBe(9);
  });
});

describe('toStoredFrame', () => {
  const frame = (data: string): SseFrame => ({ event: 'message', id: null, data, atMs: 5 });

  it('parses a JSON payload so a frame reads like the message it carried', () => {
    expect(toStoredFrame(frame('{"jsonrpc":"2.0","id":1}')).data).toEqual({ jsonrpc: '2.0', id: 1 });
  });

  it('keeps a non-JSON payload as text', () => {
    expect(toStoredFrame(frame('[DONE]')).data).toBe('[DONE]');
  });

  it('carries the event, id and timing across unchanged', () => {
    expect(toStoredFrame({ event: 'progress', id: '9', data: '{}', atMs: 77 })).toMatchObject({
      event: 'progress',
      id: '9',
      atMs: 77,
    });
  });
});
