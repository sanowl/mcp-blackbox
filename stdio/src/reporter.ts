import { Exchange } from './exchange-log';

export interface ReporterOptions {
  apiUrl: string;
  targetId: string;
  apiKey: string | null;
  sessionId: string | null;
  /** Where to complain. Never stdout: that is the protocol stream. */
  warn: (message: string) => void;
  /** Injectable so the reporter can be tested without a server. */
  send?: typeof fetch;
  maxInFlight?: number;
}

/**
 * Posts exchanges to blackbox without ever getting in the way of the pipe.
 *
 * This is the rule the whole wrapper is built around: a recorder must not break
 * the thing it records. So reporting is fire-and-forget, bounded, and every
 * failure is a counter and a line on stderr rather than an exception that
 * reaches the stream. If blackbox is down, the MCP server keeps working and the
 * wrapper says how many traces it dropped.
 */
export class Reporter {
  private inFlight = 0;
  private readonly settled: Promise<void>[] = [];
  private droppedForBackpressure = 0;
  private failed = 0;
  private sent = 0;

  constructor(private readonly options: ReporterOptions) {}

  report(exchange: Exchange): void {
    const limit = this.options.maxInFlight ?? 16;

    if (this.inFlight >= limit) {
      // Dropping is the least bad option left: queueing without bound trades a
      // memory leak for a lost trace, and blocking would stall the server.
      this.droppedForBackpressure += 1;
      return;
    }

    this.inFlight += 1;
    this.settled.push(this.post(exchange).finally(() => void (this.inFlight -= 1)));
  }

  /** Waits for what is in flight, so exit does not truncate the last few traces. */
  async flush(timeoutMs = 3000): Promise<void> {
    const pending = Promise.all(this.settled.splice(0));
    let timer: NodeJS.Timeout | undefined;

    await Promise.race([
      pending,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
        timer.unref();
      }),
    ]);

    if (timer) clearTimeout(timer);
  }

  summary(): string {
    const parts = [`${this.sent} trace(s) recorded`];
    if (this.failed > 0) parts.push(`${this.failed} failed to send`);
    if (this.droppedForBackpressure > 0) parts.push(`${this.droppedForBackpressure} dropped under load`);
    return parts.join(', ');
  }

  private async post(exchange: Exchange): Promise<void> {
    const send = this.options.send ?? fetch;

    try {
      const res = await send(`${this.options.apiUrl}/targets/${this.options.targetId}/traces`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(this.options.apiKey ? { 'x-api-key': this.options.apiKey } : {}),
        },
        body: JSON.stringify({
          requestBody: exchange.requestBody,
          responseBody: exchange.responseBody,
          status: exchange.status,
          latencyMs: exchange.latencyMs,
          errorDetail: exchange.errorDetail,
          sessionId: this.options.sessionId,
        }),
      });

      if (!res.ok) {
        this.failed += 1;
        this.options.warn(`blackbox refused a trace: ${res.status} ${res.statusText}`);
        return;
      }

      this.sent += 1;
    } catch (err: any) {
      this.failed += 1;
      this.options.warn(`could not reach blackbox: ${err?.message ?? 'unknown error'}`);
    }
  }
}
