import { createHash } from 'crypto';

export interface FingerprintInput {
  rpcMethod: string | null;
  toolName: string | null;
  errorCode: number | null;
  httpStatus: number | null;
  errorDetail: string | null;
}

export interface Fingerprint {
  hash: string;
  title: string;
  normalized: string;
}

/**
 * Strips the parts of an error message that change between otherwise
 * identical failures. Order matters: uuids and urls are collapsed before
 * the generic number rule gets to eat pieces of them.
 */
const RULES: [RegExp, string][] = [
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>'],
  [/\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, '<email>'],
  [/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '<url>'],
  [/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}\S*/g, '<timestamp>'],
  [/\b0x[0-9a-f]+\b/gi, '<hex>'],
  [/\b[0-9a-f]{8,}\b/gi, '<hex>'],
  [/"[^"]*"/g, '"<str>"'],
  [/'[^']*'/g, "'<str>'"],
  [/\d+(?:\.\d+)?/g, '<n>'],
];

export function normalizeErrorMessage(message: string): string {
  let out = message;
  for (const [pattern, replacement] of RULES) out = out.replace(pattern, replacement);
  return out.replace(/\s+/g, ' ').trim().slice(0, 300);
}

/**
 * Groups failures that are the same problem. Two calls fingerprint alike
 * when they failed the same way on the same method and tool, regardless
 * of the ids, timings and numbers in the message — so a repeating error
 * becomes one incident with a count rather than a wall of rows.
 */
export function fingerprintError(input: FingerprintInput): Fingerprint {
  const normalized = normalizeErrorMessage(input.errorDetail ?? '');

  const parts = [
    input.rpcMethod ?? '',
    input.toolName ?? '',
    input.errorCode === null ? '' : String(input.errorCode),
    input.httpStatus === null ? '' : String(input.httpStatus),
    normalized,
  ];

  return {
    hash: createHash('sha256').update(parts.join(' ')).digest('hex').slice(0, 16),
    title: buildTitle(input, normalized),
    normalized,
  };
}

function buildTitle(input: FingerprintInput, normalized: string): string {
  const subject = input.toolName ?? input.rpcMethod ?? (input.httpStatus ? `HTTP ${input.httpStatus}` : 'request');
  const code = input.errorCode !== null ? ` (${input.errorCode})` : '';
  const detail = normalized === '' ? 'failed' : normalized;
  return `${subject}${code}: ${detail}`.slice(0, 200);
}
