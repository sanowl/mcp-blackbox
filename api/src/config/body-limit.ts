export const DEFAULT_MAX_BODY = '25mb';

/**
 * Express defaults to a 100kb JSON body, which is fine for a normal API
 * and wrong for a proxy. An MCP call carrying a document — a tool
 * returning a page of text, a client sending one — goes straight past
 * 100kb, and blackbox would reject a request the real target would have
 * accepted. That changes the behaviour of the traffic it exists to
 * observe, and the rejection happens in the body parser before any
 * controller runs, so nothing is recorded either: the call fails and
 * leaves no trace of why.
 */
export function readBodyLimit(configured: string | undefined): string {
  const trimmed = (configured ?? '').trim();
  if (!trimmed) return DEFAULT_MAX_BODY;
  return /^\d+(\.\d+)?(b|kb|mb|gb)$/i.test(trimmed) ? trimmed : DEFAULT_MAX_BODY;
}
