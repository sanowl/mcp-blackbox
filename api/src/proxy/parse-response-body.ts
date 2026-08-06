/**
 * Turns the raw, fully-drained response body into something worth
 * storing on a trace. A plain JSON body parses directly. An
 * SSE-framed body (Content-Type: text/event-stream) can carry more
 * than one `data:` event before the stream ends — each is parsed
 * individually; a single message is unwrapped, several are kept as
 * an array so a trace can show the whole exchange.
 */
export function parseResponseBody(rawText: string, contentType: string): unknown {
  if (!contentType.includes('text/event-stream')) {
    if (!rawText) return null;
    try {
      return JSON.parse(rawText);
    } catch {
      return rawText;
    }
  }

  const messages = rawText
    .split('\n\n')
    .map((frame) => frame.split('\n').find((line) => line.startsWith('data:')))
    .filter((line): line is string => Boolean(line))
    .map((line) => line.slice(5).trim())
    .filter((data) => data.length > 0)
    .map((data) => {
      try {
        return JSON.parse(data);
      } catch {
        return data;
      }
    });

  if (messages.length === 0) return rawText || null;
  return messages.length === 1 ? messages[0] : messages;
}
