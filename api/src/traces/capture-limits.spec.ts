import {
  DEFAULT_MAX_CAPTURED_BYTES,
  PREVIEW_CHARS,
  TRUNCATION_MARKER,
  capCapturedBody,
  capFrameData,
  isTruncatedBody,
  readMaxCapturedBytes,
} from './capture-limits';

const big = (chars: number) => ({ jsonrpc: '2.0', result: { text: 'x'.repeat(chars) } });

describe('capCapturedBody', () => {
  it('keeps a body that is inside the limit, unchanged and identical', () => {
    const body = { jsonrpc: '2.0', id: 1, result: { tools: [] } };
    const capped = capCapturedBody(body, 1000);

    expect(capped.truncated).toBe(false);
    expect(capped.value).toBe(body);
  });

  it('replaces a body over the limit with a marker', () => {
    const capped = capCapturedBody(big(5000), 1000);

    expect(capped.truncated).toBe(true);
    expect(isTruncatedBody(capped.value)).toBe(true);
  });

  it('records the real size in the marker', () => {
    const body = big(5000);
    const capped = capCapturedBody(body, 1000);

    expect((capped.value as any).bytes).toBe(Buffer.byteLength(JSON.stringify(body)));
  });

  it('keeps the opening of the body so the trace still says what the call was', () => {
    const capped = capCapturedBody(big(5000), 1000);

    expect((capped.value as any).preview).toContain('"jsonrpc":"2.0"');
    expect((capped.value as any).preview.length).toBeLessThanOrEqual(PREVIEW_CHARS);
  });

  it('does not split a surrogate pair at the end of the preview', () => {
    const body = { text: '😀'.repeat(4000) };
    const preview: string = (capCapturedBody(body, 100).value as any).preview;

    expect(preview).toBe(JSON.stringify(body).slice(0, preview.length));
    // a lone high surrogate would make this false
    expect(preview).toEqual([...preview].join(''));
  });

  it('is exact at the boundary', () => {
    const body = { a: 'bbbb' }; // {"a":"bbbb"} is 12 bytes
    const bytes = Buffer.byteLength(JSON.stringify(body));

    expect(capCapturedBody(body, bytes).truncated).toBe(false);
    expect(capCapturedBody(body, bytes - 1).truncated).toBe(true);
  });

  it('measures bytes rather than characters', () => {
    // Three characters, nine bytes of UTF-8, plus the two quotes
    const body = '日本語';
    expect(capCapturedBody(body, 10).truncated).toBe(true);
    expect(capCapturedBody(body, 11).truncated).toBe(false);
  });

  it('treats a limit of zero or less as unlimited', () => {
    const body = big(100_000);
    expect(capCapturedBody(body, 0)).toEqual({ value: body, truncated: false });
    expect(capCapturedBody(body, -1)).toEqual({ value: body, truncated: false });
  });

  it('leaves an absent body absent rather than marking it', () => {
    expect(capCapturedBody(null, 10)).toEqual({ value: null, truncated: false });
    expect(capCapturedBody(undefined, 10)).toEqual({ value: null, truncated: false });
  });

  it('caps a large array body too, not just an object', () => {
    const batch = Array.from({ length: 2000 }, (_, i) => ({ jsonrpc: '2.0', id: i, method: 'tools/list' }));
    expect(capCapturedBody(batch, 1000).truncated).toBe(true);
  });

  it('keeps a body it cannot serialise rather than deciding it is unstorable', () => {
    const circular: any = { a: 1 };
    circular.self = circular;

    expect(capCapturedBody(circular, 10)).toEqual({ value: circular, truncated: false });
  });
});

describe('isTruncatedBody', () => {
  it('recognises the marker', () => {
    expect(isTruncatedBody({ [TRUNCATION_MARKER]: true, bytes: 1, preview: '' })).toBe(true);
  });

  it('does not mistake an ordinary body for one', () => {
    expect(isTruncatedBody({ jsonrpc: '2.0' })).toBe(false);
    expect(isTruncatedBody({ [TRUNCATION_MARKER]: 'yes' })).toBe(false);
    expect(isTruncatedBody(null)).toBe(false);
    expect(isTruncatedBody('truncated')).toBe(false);
  });
});

describe('readMaxCapturedBytes', () => {
  it('defaults to 1mb', () => {
    expect(readMaxCapturedBytes(undefined)).toBe(DEFAULT_MAX_CAPTURED_BYTES);
    expect(readMaxCapturedBytes('')).toBe(DEFAULT_MAX_CAPTURED_BYTES);
    expect(readMaxCapturedBytes('   ')).toBe(DEFAULT_MAX_CAPTURED_BYTES);
  });

  it('reads a plain byte count', () => {
    expect(readMaxCapturedBytes('2048')).toBe(2048);
    expect(readMaxCapturedBytes('0')).toBe(0);
  });

  it('reads the same suffixes MAX_BODY_SIZE uses', () => {
    expect(readMaxCapturedBytes('512kb')).toBe(524288);
    expect(readMaxCapturedBytes('2mb')).toBe(2097152);
    expect(readMaxCapturedBytes('1GB')).toBe(1073741824);
    expect(readMaxCapturedBytes('1.5mb')).toBe(1572864);
    expect(readMaxCapturedBytes(' 256kb ')).toBe(262144);
  });

  it('falls back to the default rather than to zero on nonsense', () => {
    expect(readMaxCapturedBytes('lots')).toBe(DEFAULT_MAX_CAPTURED_BYTES);
    expect(readMaxCapturedBytes('-5mb')).toBe(DEFAULT_MAX_CAPTURED_BYTES);
    expect(readMaxCapturedBytes('1tb')).toBe(DEFAULT_MAX_CAPTURED_BYTES);
  });
});

describe('capFrameData', () => {
  const frame = (data: unknown) => ({ event: 'message', id: null, atMs: 1, data });

  it('leaves frames alone when they fit the budget', () => {
    const frames = [frame({ step: 1 }), frame({ step: 2 })];
    const capped = capFrameData(frames, 1000);

    expect(capped.truncated).toBe(false);
    expect(capped.frames).toEqual(frames);
  });

  it('spends one budget across the whole stream rather than per frame', () => {
    // Each frame is comfortably under the limit on its own; together they are not.
    const frames = Array.from({ length: 20 }, () => frame({ text: 'x'.repeat(200) }));
    const capped = capFrameData(frames, 1000);

    expect(capped.truncated).toBe(true);
    const kept = capped.frames.filter((f) => !isTruncatedBody(f.data));
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(frames.length);
  });

  it('spends the budget on the earliest frames', () => {
    const frames = Array.from({ length: 10 }, (_, i) => frame({ index: i, text: 'y'.repeat(300) }));
    const capped = capFrameData(frames, 700);

    expect(isTruncatedBody(capped.frames[0].data)).toBe(false);
    expect(isTruncatedBody(capped.frames[9].data)).toBe(true);
  });

  it('keeps the timing of a frame whose payload it dropped', () => {
    const frames = [frame({ text: 'z'.repeat(5000) })];
    const [capped] = capFrameData(frames, 100).frames;

    expect(capped).toMatchObject({ event: 'message', atMs: 1 });
    expect(isTruncatedBody(capped.data)).toBe(true);
  });

  it('treats a limit of zero or less as unlimited', () => {
    const frames = [frame({ text: 'z'.repeat(5000) })];
    expect(capFrameData(frames, 0)).toEqual({ frames, truncated: false });
  });

  it('handles a stream with no frames', () => {
    expect(capFrameData([], 100)).toEqual({ frames: [], truncated: false });
  });
});
