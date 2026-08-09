export type RpcMessage = Record<string, unknown>;

export interface RpcRequestFacts {
  method: string | null;
  id: string | null;
  toolName: string | null;
  isNotification: boolean;
  batchSize: number;
}

export interface RpcResponseFacts {
  errorCode: number | null;
  errorMessage: string | null;
  /** A tools/call that failed inside the tool: a normal result carrying isError. */
  toolFailed: boolean;
}

export function isRecord(value: unknown): value is RpcMessage {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A JSON-RPC payload is either one message or a batch of them. Everything
 * downstream reads the same shape, so normalise once here.
 */
export function toRpcMessages(body: unknown): RpcMessage[] {
  if (Array.isArray(body)) return body.filter(isRecord);
  if (isRecord(body)) return [body];
  return [];
}

export function normalizeId(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return null;
}

/**
 * Pulls the facts worth indexing off a request. A batch is described by
 * its first message plus a count — enough to answer "what was this call"
 * without unpacking the whole payload on every query.
 */
export function decodeRequest(body: unknown): RpcRequestFacts {
  const messages = toRpcMessages(body);
  const first = messages[0];

  if (!first) {
    return { method: null, id: null, toolName: null, isNotification: false, batchSize: 0 };
  }

  const method = typeof first.method === 'string' ? first.method : null;
  const id = normalizeId(first.id);

  return {
    method,
    id,
    toolName: extractToolName(method, first),
    isNotification: method !== null && id === null,
    batchSize: messages.length,
  };
}

/**
 * A tools/call can fail two different ways: a JSON-RPC error envelope, or
 * a perfectly normal result carrying isError. The second one is invisible
 * to the HTTP status and to the error envelope, and it is the one that
 * actually bites — the call "succeeded" and the tool did not.
 */
export function decodeResponse(body: unknown): RpcResponseFacts {
  const messages = toRpcMessages(body);

  const failed = messages.find((message) => isRecord(message.error));
  const error = failed ? (failed.error as RpcMessage) : null;

  return {
    errorCode: typeof error?.code === 'number' ? error.code : null,
    errorMessage: typeof error?.message === 'string' ? error.message : null,
    toolFailed: messages.some((message) => isRecord(message.result) && message.result.isError === true),
  };
}

function extractToolName(method: string | null, message: RpcMessage): string | null {
  if (method !== 'tools/call') return null;
  const params = message.params;
  if (!isRecord(params) || typeof params.name !== 'string') return null;
  return params.name;
}
