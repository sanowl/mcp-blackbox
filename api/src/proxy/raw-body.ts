/**
 * The proxy reads request bodies as bytes, not as parsed JSON, because a
 * recorder that re-serialises what it received is not recording what
 * happened. JSON.stringify(JSON.parse(x)) is not x: key order survives
 * but 1.0 becomes 1, a 64-bit id loses precision, duplicate keys collapse,
 * and escapes are rewritten. The target sees a request the client never
 * sent, and the trace agrees with the target rather than with the client.
 *
 * Bytes in, same bytes out, and a parsed copy kept only for decoding and
 * redaction.
 */

/**
 * body-parser leaves req.body as an empty object when there was nothing to
 * parse — a GET, a DELETE, or a POST with no content-length. That is not a
 * body, and storing it as one would put `{}` in the trace where the client
 * sent nothing at all.
 */
export function asCapturedBuffer(value: unknown): Buffer | null {
  if (!Buffer.isBuffer(value)) return null;
  return value.length === 0 ? null : value;
}

/**
 * Decodes captured bytes into something worth storing on a trace. JSON
 * when it parses, the text when it does not — a malformed request is
 * exactly the kind of thing worth having a record of, so it is kept as
 * received rather than discarded.
 */
export function decodeCapturedBody(raw: Buffer | null): unknown {
  if (!raw || raw.length === 0) return null;

  const text = raw.toString('utf-8');
  if (text.trim() === '') return text;

  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
