import { matchesPath } from '../redaction/redact';

export type ChangeKind = 'changed' | 'added' | 'removed';

export interface JsonChange {
  /**
   * Dotted path to what differed, array indices included as segments —
   * `result.content.0.text`. The same grammar REDACT_PATHS uses, so an
   * ignore pattern learned in one place works in the other.
   */
  path: string;
  kind: ChangeKind;
  before?: unknown;
  after?: unknown;
}

export interface JsonDiff {
  identical: boolean;
  changes: JsonChange[];
  /** How many differences there were, which is not always how many are listed. */
  changeCount: number;
  /** True when changes was cut short by maxChanges. */
  capped: boolean;
}

export interface DiffOptions {
  /**
   * Paths to treat as equal however they differ, in the REDACT_PATHS
   * grammar: `*` is one segment, `**` is any depth. A replay of a call
   * that returns a timestamp or a generated id differs every time, and
   * that difference is noise rather than a regression.
   */
  ignorePaths?: string[];
  maxChanges?: number;
}

export const DEFAULT_MAX_CHANGES = 200;

/**
 * Structural difference between two decoded JSON bodies.
 *
 * Built for replay: a recorded response and the response the target gives
 * now. A textual diff of two pretty-printed bodies answers "are these the
 * same bytes", which is almost never the question — key order and
 * whitespace are not regressions. This answers "which values changed",
 * which is.
 */
export function diffJson(before: unknown, after: unknown, options: DiffOptions = {}): JsonDiff {
  const ignore = (options.ignorePaths ?? []).map((path) => path.split('.'));
  const maxChanges = options.maxChanges ?? DEFAULT_MAX_CHANGES;

  const changes: JsonChange[] = [];
  let changeCount = 0;

  const record = (change: JsonChange) => {
    changeCount += 1;
    if (changes.length < maxChanges) changes.push(change);
  };

  const walk = (a: unknown, b: unknown, path: string[]) => {
    if (ignore.some((pattern) => matchesPath(path, pattern))) return;

    if (Array.isArray(a) && Array.isArray(b)) {
      for (let index = 0; index < Math.max(a.length, b.length); index++) {
        const child = [...path, String(index)];
        if (index >= a.length) record({ path: render(child), kind: 'added', after: b[index] });
        else if (index >= b.length) record({ path: render(child), kind: 'removed', before: a[index] });
        else walk(a[index], b[index], child);
      }
      return;
    }

    if (isPlainObject(a) && isPlainObject(b)) {
      for (const key of unionOfKeys(a, b)) {
        const child = [...path, key];
        const inA = Object.prototype.hasOwnProperty.call(a, key);
        const inB = Object.prototype.hasOwnProperty.call(b, key);

        if (!inA) record({ path: render(child), kind: 'added', after: b[key] });
        else if (!inB) record({ path: render(child), kind: 'removed', before: a[key] });
        else walk(a[key], b[key], child);
      }
      return;
    }

    if (!sameValue(a, b)) {
      record({ path: render(path), kind: 'changed', before: a, after: b });
    }
  };

  walk(before, after, []);

  return {
    identical: changeCount === 0,
    changes,
    changeCount,
    capped: changeCount > changes.length,
  };
}

/** The root itself, when the whole body changed, has no path of its own. */
function render(path: string[]): string {
  return path.length === 0 ? '' : path.join('.');
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function unionOfKeys(a: Record<string, unknown>, b: Record<string, unknown>): string[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])];
}

/**
 * Strict equality, except that two nulls and two undefineds are equal and
 * a number is never equal to its string spelling — a target that starts
 * returning "200" where it returned 200 has changed, whatever == thinks.
 */
function sameValue(a: unknown, b: unknown): boolean {
  return a === b;
}
