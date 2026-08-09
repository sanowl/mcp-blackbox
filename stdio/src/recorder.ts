import { Readable, Writable } from 'stream';
import { ExchangeLog } from './exchange-log';
import { LineFrameReader } from './line-frames';
import { Reporter } from './reporter';

export interface RecorderStreams {
  /** What the client sends: our stdin. */
  clientIn: Readable;
  /** Where it has to arrive: the server's stdin. */
  serverIn: Writable;
  /** What the server answers: its stdout. */
  serverOut: Readable;
  /** Where that has to arrive: our stdout. */
  clientOut: Writable;
}

/**
 * Sits in the middle of the two pipes and copies bytes across, keeping a copy
 * to read.
 *
 * Every chunk is written on before it is parsed. A recorder that parsed first
 * would add its own latency to every message and, worse, could drop a message
 * it failed to understand — so the copy is the side effect and the passthrough
 * is the main line. Nothing here can reorder or reshape what crosses: the bytes
 * written are the bytes received.
 */
export function record(streams: RecorderStreams, log: ExchangeLog, reporter: Reporter): void {
  pipe(streams.clientIn, streams.serverIn, 'to-server', log, reporter);
  pipe(streams.serverOut, streams.clientOut, 'to-client', log, reporter);
}

function pipe(
  from: Readable,
  to: Writable,
  direction: 'to-server' | 'to-client',
  log: ExchangeLog,
  reporter: Reporter,
): void {
  const frames = new LineFrameReader();

  from.on('data', (chunk: Buffer) => {
    to.write(chunk);

    for (const message of frames.push(chunk)) {
      if (!message.parsed) continue; // not JSON-RPC; nothing to correlate
      for (const exchange of log.accept(message.value, direction)) reporter.report(exchange);
    }
  });

  from.on('end', () => {
    for (const message of frames.flush()) {
      if (!message.parsed) continue;
      for (const exchange of log.accept(message.value, direction)) reporter.report(exchange);
    }

    // Closing our side of the child's stdin is how a well-behaved MCP server
    // learns the conversation is over and exits.
    if (direction === 'to-server') to.end();
  });
}
