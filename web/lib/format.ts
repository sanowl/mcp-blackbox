/**
 * Small formatting shared by the panels, so "1 frames" and "1 calls" only
 * have to be got right once.
 */
export function plural(count: number, singular: string, many = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : many}`;
}

/** A null latency means "nothing in this window", which is not zero milliseconds. */
export function ms(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : `${value}ms`;
}

/** How the trace was addressed under the proxy: the target itself, or a path under it. */
export function endpointOf(requestMethod: string, requestPath: string | null): string {
  return requestPath ? `${requestMethod} /${requestPath}` : `${requestMethod} (target)`;
}
