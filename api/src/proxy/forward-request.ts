export interface ForwardResult {
  httpStatus: number | null;
  responseHeaders: Record<string, string>;
  latencyMs: number;
  requestError: string | null;
  bodyStream: ReadableStream<Uint8Array> | null;
}

// The headers MCP's Streamable HTTP transport actually depends on:
// Authorization for OAuth-protected servers, Mcp-Session-Id to keep a
// session alive across calls, Accept for content negotiation (a
// spec-compliant server can reject a request that doesn't offer both
// json and event-stream), and the protocol version pin.
const FORWARDED_REQUEST_HEADERS = ['authorization', 'mcp-session-id', 'mcp-protocol-version'];

export function buildForwardHeaders(inbound: Record<string, string | string[] | undefined>): Record<string, string> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    // Always both formats, regardless of what the caller sent. A
    // well-behaved MCP client sends this anyway; a generic caller
    // (curl, a browser, anything with its own default Accept) must
    // not be able to strip the one header a spec-compliant target
    // actually requires.
    accept: 'application/json, text/event-stream',
  };

  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = inbound[name];
    if (typeof value === 'string') headers[name] = value;
  }

  return headers;
}

/**
 * Forwards a request to the real target and reports the raw outcome.
 * The response body is returned as a stream, not buffered — SSE
 * responses need to be relayed as they arrive, not read to completion
 * first. Deliberately does not decide ok/error or parse anything here;
 * that happens once the stream has been fully relayed.
 *
 * The timeout covers the whole exchange, not just the headers. It is an
 * idle timeout once the body starts: every chunk resets it, so a slow
 * but progressing stream is fine and a stalled one is not. Without that
 * a target could send headers and then never another byte, and the
 * connection would be held open indefinitely.
 *
 * Redirects are never followed. The SSRF guard runs against the
 * registered target's hostname, so a followed redirect would reach a
 * host that was never checked — a public target could bounce us to
 * 169.254.169.254 and the response would land in the trace store.
 * Relaying the 3xx also keeps the recording honest: a redirect is a
 * thing that happened, and the caller decides what to do about it.
 */
export async function forwardRequest(
  targetUrl: string,
  method: 'GET' | 'POST' | 'DELETE',
  headers: Record<string, string>,
  body: unknown,
  timeoutMs: number,
): Promise<ForwardResult> {
  const started = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(targetUrl, {
      method,
      headers,
      body: method === 'POST' ? JSON.stringify(body) : undefined,
      signal: controller.signal,
      redirect: 'manual',
    });
    const latencyMs = Date.now() - started;

    const responseHeaders: Record<string, string> = {};
    res.headers.forEach((value, key) => {
      responseHeaders[key] = value;
    });

    if (!res.body) {
      clearTimeout(timeout);
      return { httpStatus: res.status, responseHeaders, latencyMs, requestError: null, bodyStream: null };
    }

    return {
      httpStatus: res.status,
      responseHeaders,
      latencyMs,
      requestError: null,
      bodyStream: keepAliveWhileMoving(res.body, timeout),
    };
  } catch (err: any) {
    clearTimeout(timeout);
    const latencyMs = Date.now() - started;
    const message = err?.name === 'AbortError' ? 'Timed out' : (err?.message ?? 'Proxy request failed');
    return { httpStatus: null, responseHeaders: {}, latencyMs, requestError: message, bodyStream: null };
  }
}

/**
 * Hands the abort timer to the body stream. Each chunk refreshes it, and
 * it is cleared once the stream finishes, fails, or is cancelled — so the
 * timer never outlives the request it belongs to.
 */
function keepAliveWhileMoving(
  source: ReadableStream<Uint8Array>,
  timeout: NodeJS.Timeout,
): ReadableStream<Uint8Array> {
  const reader = source.getReader();

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          clearTimeout(timeout);
          controller.close();
          return;
        }
        timeout.refresh();
        controller.enqueue(value);
      } catch (err) {
        clearTimeout(timeout);
        controller.error(err);
      }
    },
    cancel(reason) {
      clearTimeout(timeout);
      return reader.cancel(reason);
    },
  });
}
