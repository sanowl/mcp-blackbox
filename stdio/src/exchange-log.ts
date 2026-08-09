export type Direction = 'to-server' | 'to-client';

export interface Exchange {
  requestBody: unknown;
  responseBody: unknown;
  status: 'ok' | 'error';
  latencyMs: number;
  errorDetail: string | null;
  /** Which way the request went. A server can ask the client things too. */
  direction: Direction;
}

interface Pending {
  key: string;
  request: unknown;
  at: number;
  direction: Direction;
}

/**
 * Pairs requests with their responses on a bidirectional stream.
 *
 * Over HTTP a request and its response are the same exchange by construction —
 * one is the reply to the other. On a pipe they are just messages going
 * opposite ways, and the only thing tying them together is the JSON-RPC id. So
 * this holds the open requests and closes each one when its id comes back.
 *
 * Both directions matter. A server can send requests of its own (sampling,
 * roots, elicitation), and those failing is as interesting as a tool call
 * failing — treating the client-to-server direction as the only one would miss
 * half of what MCP actually does.
 */
export class ExchangeLog {
  private readonly pending = new Map<string, Pending>();

  constructor(private readonly now: () => number = Date.now) {}

  /**
   * Feeds one message in, and returns any exchanges it completed. A
   * notification completes immediately: it has no id, so nothing will ever
   * answer it, and holding it open would mean never recording it.
   */
  accept(message: unknown, direction: Direction): Exchange[] {
    if (!isRecord(message)) return [];

    if (Array.isArray(message)) return [];

    const id = idOf(message);
    const isRequest = typeof message.method === 'string';

    if (isRequest && id === null) {
      return [
        {
          requestBody: message,
          responseBody: null,
          status: 'ok',
          latencyMs: 0,
          errorDetail: null,
          direction,
        },
      ];
    }

    if (isRequest && id !== null) {
      const key = keyFor(id, direction);
      // A repeated id means the caller reused one while the first was still
      // open. The older one can no longer be matched, so it is closed as
      // unanswered rather than silently replaced.
      const displaced = this.pending.get(key);
      this.pending.set(key, { key, request: message, at: this.now(), direction });

      return displaced ? [this.orphan(displaced, 'Request id reused before a response arrived')] : [];
    }

    if (id === null) return [];

    // A response travels the opposite way from its request.
    const key = keyFor(id, direction === 'to-server' ? 'to-client' : 'to-server');
    const open = this.pending.get(key);
    if (!open) return [];

    this.pending.delete(key);

    const failure = errorIn(message);

    return [
      {
        requestBody: open.request,
        responseBody: message,
        status: failure ? 'error' : 'ok',
        latencyMs: Math.max(0, this.now() - open.at),
        errorDetail: failure,
        direction: open.direction,
      },
    ];
  }

  /**
   * Closes every request still waiting, which is what makes a crash legible: a
   * server that dies mid-call leaves the call it died on, and that unanswered
   * request is the most useful row in the trace store.
   */
  drain(reason: string): Exchange[] {
    const open = [...this.pending.values()];
    this.pending.clear();
    return open.map((entry) => this.orphan(entry, reason));
  }

  get openCount(): number {
    return this.pending.size;
  }

  private orphan(entry: Pending, reason: string): Exchange {
    return {
      requestBody: entry.request,
      responseBody: null,
      status: 'error',
      latencyMs: Math.max(0, this.now() - entry.at),
      errorDetail: reason,
      direction: entry.direction,
    };
  }
}

/**
 * A JSON-RPC error envelope, or a tools/call that failed inside an otherwise
 * fine result — the same two ways of failing the proxy already distinguishes,
 * because they are properties of the protocol rather than of the transport.
 */
export function errorIn(message: Record<string, unknown>): string | null {
  const error = message.error;
  if (isRecord(error)) {
    const code = typeof error.code === 'number' ? ` (${error.code})` : '';
    return `${typeof error.message === 'string' ? error.message : 'JSON-RPC error'}${code}`;
  }

  const result = message.result;
  if (isRecord(result) && result.isError === true) {
    return 'Tool reported isError';
  }

  return null;
}

export function idOf(message: Record<string, unknown>): string | null {
  const id = message.id;
  if (typeof id === 'string') return id;
  if (typeof id === 'number') return String(id);
  return null;
}

/**
 * Ids are only unique per direction — a client and a server can both be
 * waiting on id 1 — so the direction is part of the key.
 */
function keyFor(id: string, direction: Direction): string {
  return `${direction}:${id}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
