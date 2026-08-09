export const PLACEHOLDER = '[redacted]';

/**
 * Key names that carry a credential often enough that storing them is a
 * liability. Matched on a normalised form, so apiKey, api_key, API-KEY and
 * "api key" are all the same name.
 */
export const DEFAULT_SENSITIVE_KEYS = [
  'authorization',
  'cookie',
  'setcookie',
  'password',
  'passwd',
  'secret',
  'clientsecret',
  'token',
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'sessiontoken',
  'apikey',
  'apisecret',
  'privatekey',
  'credentials',
];

export interface RedactionConfig {
  keys: string[];
  paths: string[];
  placeholder: string;
}

export const DEFAULT_REDACTION: RedactionConfig = {
  keys: DEFAULT_SENSITIVE_KEYS,
  paths: [],
  placeholder: PLACEHOLDER,
};

const MAX_DEPTH = 24;

export function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Replaces credential-shaped values with a placeholder, leaving the shape
 * of the payload otherwise intact — a redacted trace still reads like the
 * original call, which is the point of keeping it at all.
 *
 * Key order is preserved because the walk rebuilds objects in iteration
 * order, and that matters for a recorder: a trace that reorders the
 * payload is no longer a faithful record of what was sent.
 */
export function redactBody(value: unknown, config: RedactionConfig = DEFAULT_REDACTION): unknown {
  const keys = new Set(config.keys.map(normalizeKey));
  const patterns = config.paths.map((path) => path.split('.'));

  const walk = (node: unknown, path: string[], depth: number): unknown => {
    if (depth > MAX_DEPTH) return node;

    if (Array.isArray(node)) {
      return node.map((item, index) => walk(item, [...path, String(index)], depth + 1));
    }

    if (typeof node !== 'object' || node === null) return node;

    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(node)) {
      const childPath = [...path, key];
      const sensitive = keys.has(normalizeKey(key)) || patterns.some((pattern) => matchesPath(childPath, pattern));
      out[key] = sensitive ? config.placeholder : walk(child, childPath, depth + 1);
    }
    return out;
  };

  return walk(value, [], 0);
}

/**
 * Matches a dotted path with `*` for one segment and `**` for any depth,
 * so `params.arguments.ssn` and `**.ssn` both work.
 */
export function matchesPath(path: string[], pattern: string[]): boolean {
  if (pattern.length === 0) return path.length === 0;

  const [head, ...rest] = pattern;

  if (head === '**') {
    for (let i = 0; i <= path.length; i++) {
      if (matchesPath(path.slice(i), rest)) return true;
    }
    return false;
  }

  if (path.length === 0) return false;
  if (head !== '*' && head !== path[0]) return false;

  return matchesPath(path.slice(1), rest);
}

export function readRedactionConfig(source: {
  keys?: string;
  paths?: string;
}): RedactionConfig {
  return {
    keys: [...DEFAULT_SENSITIVE_KEYS, ...splitList(source.keys)],
    paths: splitList(source.paths),
    placeholder: PLACEHOLDER,
  };
}

function splitList(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '');
}
