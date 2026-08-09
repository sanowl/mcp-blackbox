import { StringDecoder } from 'string_decoder';

/**
 * Reassembles newline-delimited JSON messages out of a byte stream.
 *
 * MCP's stdio transport puts one JSON object per line and forbids embedded
 * newlines, which makes the framing simple and the chunk boundaries hostile:
 * a pipe splits wherever it likes, including halfway through a multi-byte
 * character. A StringDecoder holds partial UTF-8 back, and a trailing \r is
 * dropped rather than treated as content, because a server written on Windows
 * will send \r\n.
 *
 * Lines that are not JSON are handed back too. A stdio server that prints a
 * warning to stdout instead of stderr is breaking the protocol, and that is
 * exactly the kind of thing worth having a record of rather than swallowing.
 */
export interface LineMessage {
  raw: string;
  value: unknown;
  /** False when the line was not JSON at all. */
  parsed: boolean;
}

export class LineFrameReader {
  private readonly decoder = new StringDecoder('utf-8');
  private pending = '';

  push(chunk: Buffer): LineMessage[] {
    this.pending += this.decoder.write(chunk);

    const lines = this.pending.split('\n');
    this.pending = lines.pop() ?? '';

    return lines.map(toMessage).filter((message): message is LineMessage => message !== null);
  }

  /**
   * Whatever was left when the stream closed. A server killed mid-write leaves
   * a partial line, and a well-behaved one that simply does not end with a
   * newline leaves a whole one.
   */
  flush(): LineMessage[] {
    const remaining = this.pending + this.decoder.end();
    this.pending = '';

    const message = toMessage(remaining);
    return message ? [message] : [];
  }
}

function toMessage(line: string): LineMessage | null {
  const raw = line.endsWith('\r') ? line.slice(0, -1) : line;
  if (raw.trim() === '') return null;

  try {
    return { raw, value: JSON.parse(raw), parsed: true };
  } catch {
    return { raw, value: raw, parsed: false };
  }
}
