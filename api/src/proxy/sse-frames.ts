import { StringDecoder } from 'string_decoder';

export interface SseFrame {
  /** The SSE event name, when the server named one. */
  event: string | null;
  /** The SSE event id, when the server sent one. */
  id: string | null;
  /** The data payload, with multi-line data joined by newlines as the spec requires. */
  data: string;
  /** Milliseconds from the start of the request to the moment this frame completed. */
  atMs: number;
}

/**
 * Reassembles SSE frames out of a byte stream, one chunk at a time.
 *
 * A streamed MCP response used to be stored as whatever the concatenated
 * text happened to parse into, which loses the two things a stream is
 * interesting for: how many messages there were and when each one
 * arrived. A tool that answers in eight seconds because the first token
 * took seven and a tool that answers in eight seconds because every token
 * was slow are different failures, and the trace could not tell them
 * apart.
 *
 * Chunk boundaries land wherever TCP puts them, so nothing here may
 * assume a chunk is a frame, a line, or even a whole character — a
 * StringDecoder holds back partial UTF-8 sequences, and a trailing \r is
 * held back in case the \n of its \r\n is in the next chunk.
 */
export class SseFrameReader {
  private readonly decoder = new StringDecoder('utf-8');
  private pending = '';

  constructor(private readonly now: () => number) {}

  push(chunk: Buffer): SseFrame[] {
    this.pending += normalizeNewlines(this.decoder.write(chunk));

    // A lone trailing \r may be the first half of a \r\n. Hold it back so
    // it is not mistaken for a line ending of its own.
    let text = this.pending;
    if (text.endsWith('\r')) {
      this.pending = '\r';
      text = text.slice(0, -1);
    } else {
      this.pending = '';
    }

    const parts = text.split('\n\n');
    this.pending = (parts.pop() ?? '') + this.pending;

    return parts.map((part) => this.parse(part)).filter((frame): frame is SseFrame => frame !== null);
  }

  /**
   * Whatever is left when the stream ends. A well-behaved server
   * terminates its last frame with a blank line; a server that dies
   * mid-response does not, and that unterminated frame is precisely the
   * one worth keeping.
   */
  flush(): SseFrame[] {
    const remaining = normalizeNewlines(this.pending + this.decoder.end());
    this.pending = '';

    return remaining
      .split('\n\n')
      .map((part) => this.parse(part))
      .filter((frame): frame is SseFrame => frame !== null);
  }

  /**
   * Returns null for anything that is not a dispatchable message: a
   * comment-only heartbeat, a bare `id:` reconnection hint, or the blank
   * space between frames. Following the spec here also keeps the frame
   * count meaningful — a server that pings every second would otherwise
   * fill a trace with heartbeats.
   */
  private parse(part: string): SseFrame | null {
    let event: string | null = null;
    let id: string | null = null;
    const data: string[] = [];

    for (const line of part.split('\n')) {
      if (line === '' || line.startsWith(':')) continue;

      const colon = line.indexOf(':');
      const field = colon === -1 ? line : line.slice(0, colon);
      let value = colon === -1 ? '' : line.slice(colon + 1);
      if (value.startsWith(' ')) value = value.slice(1);

      if (field === 'data') data.push(value);
      else if (field === 'event') event = value;
      else if (field === 'id') id = value;
    }

    if (data.length === 0) return null;

    return { event, id, data: data.join('\n'), atMs: this.now() };
  }
}

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

/**
 * Frames as they are stored on a trace: the payload parsed when it is
 * JSON, kept as text when it is not, so a frame reads like the message it
 * carried instead of like an escaped string.
 */
export interface StoredFrame {
  event: string | null;
  id: string | null;
  atMs: number;
  data: unknown;
}

/**
 * Bounds how many frames a single trace can hold. A server that streams
 * for an hour would otherwise put an unbounded array in one jsonb column.
 *
 * Both ends are kept rather than the first N, because both ends are
 * evidence: the head shows how the stream started and the tail shows what
 * it was doing when it stopped, which is the half that matters when it
 * stopped badly. Nothing marks the gap in the array itself — frameCount
 * against the stored length says how many are missing, and the atMs on
 * either side of the seam says where.
 */
export function capFrames<T>(frames: T[], max: number): T[] {
  if (max <= 0) return [];
  if (frames.length <= max) return frames;

  const head = Math.ceil(max / 2);
  const tail = max - head;
  return tail === 0 ? frames.slice(0, head) : [...frames.slice(0, head), ...frames.slice(-tail)];
}

export function toStoredFrame(frame: SseFrame): StoredFrame {
  let data: unknown = frame.data;
  try {
    data = JSON.parse(frame.data);
  } catch {
    // Not JSON — an SSE stream is allowed to carry anything, and the text
    // is more useful than nothing.
  }

  return { event: frame.event, id: frame.id, atMs: frame.atMs, data };
}
