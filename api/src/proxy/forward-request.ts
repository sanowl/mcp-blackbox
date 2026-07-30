export interface ForwardResult {
  httpStatus: number | null;
  responseBody: unknown;
  latencyMs: number;
  requestError: string | null;
}

/**
 * Forwards a request body to the real target URL and reports the raw
 * outcome. Deliberately does not decide ok/error here — that's
 * classifyTrace's job, so it can be tested independently of the network.
 */
export async function forwardToTarget(targetUrl: string, body: unknown, timeoutMs: number): Promise<ForwardResult> {
  const started = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const latencyMs = Date.now() - started;
    const text = await res.text();

    let responseBody: unknown;
    try {
      responseBody = JSON.parse(text);
    } catch {
      responseBody = text;
    }

    return { httpStatus: res.status, responseBody, latencyMs, requestError: null };
  } catch (err: any) {
    const latencyMs = Date.now() - started;
    const message = err?.name === 'AbortError' ? 'Timed out' : (err?.message ?? 'Proxy request failed');
    return { httpStatus: null, responseBody: null, latencyMs, requestError: message };
  } finally {
    clearTimeout(timeout);
  }
}
