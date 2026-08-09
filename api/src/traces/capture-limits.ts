export const DEFAULT_MAX_CAPTURED_BYTES = 1_048_576; // 1mb
export const PREVIEW_CHARS = 2048;
export const TRUNCATION_MARKER = '__blackboxTruncated';

export interface TruncatedBody {
  [TRUNCATION_MARKER]: true;
  /** Size of the body that was not stored, in bytes of its JSON form. */
  bytes: number;
  /** The beginning of it, so the trace still says what kind of call this was. */
  preview: string;
}

export interface CappedBody {
  value: unknown;
  truncated: boolean;
}

/**
 * Bounds what one trace can put in Postgres.
 *
 * Raising the request limit to 25mb made blackbox transparent to large
 * payloads and left the storage side of that unanswered: a target that
 * returns documents can write 25mb of jsonb per call, twice, and the
 * retention sweep counts rows rather than bytes — 200 traces per target is
 * within policy at any size. The disk fills while every configured limit
 * is being respected.
 *
 * An over-limit body is replaced by a marker holding its real size and its
 * opening bytes. That keeps the thing a trace is for — which call this
 * was, and what came back — while refusing to keep the megabytes. It is
 * deliberately not a silent drop: a body that reads as `null` is
 * indistinguishable from a call that had no body, and the difference
 * matters when you are reading a trace to find out what happened.
 *
 * A limit of zero or less means unlimited, the same off-switch convention
 * as PINNED_MAX_AGE_DAYS.
 */
export function capCapturedBody(value: unknown, maxBytes: number): CappedBody {
  if (value === null || value === undefined) return { value: null, truncated: false };
  if (maxBytes <= 0) return { value, truncated: false };

  const serialized = safeStringify(value);
  if (serialized === null) return { value, truncated: false };

  const bytes = Buffer.byteLength(serialized, 'utf-8');
  if (bytes <= maxBytes) return { value, truncated: false };

  const marker: TruncatedBody = {
    [TRUNCATION_MARKER]: true,
    bytes,
    preview: cutCleanly(serialized, PREVIEW_CHARS),
  };

  return { value: marker, truncated: true };
}

export function isTruncatedBody(value: unknown): value is TruncatedBody {
  return typeof value === 'object' && value !== null && (value as Record<string, unknown>)[TRUNCATION_MARKER] === true;
}

/**
 * Reads a byte limit written either as a plain number or with the same
 * suffixes MAX_BODY_SIZE accepts, because having one of the two limits
 * spelled `25mb` and the other `1048576` is how a deployment ends up
 * setting the wrong one.
 */
export function readMaxCapturedBytes(configured: string | undefined): number {
  const raw = (configured ?? '').trim().toLowerCase();
  if (raw === '') return DEFAULT_MAX_CAPTURED_BYTES;

  const match = /^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)?$/.exec(raw);
  if (!match) return DEFAULT_MAX_CAPTURED_BYTES;

  const scale = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3 }[match[2] ?? 'b'] ?? 1;
  return Math.floor(Number(match[1]) * scale);
}

function safeStringify(value: unknown): string | null {
  try {
    const serialized = JSON.stringify(value);
    return typeof serialized === 'string' ? serialized : null;
  } catch {
    // A body that will not serialise cannot be measured, and TypeORM would
    // fail on it downstream anyway. Leaving it alone keeps this function
    // from being the thing that decides a trace is unstorable.
    return null;
  }
}

/**
 * Slices without splitting a surrogate pair, so a preview that ends on an
 * emoji is not left holding half of one.
 */
function cutCleanly(text: string, chars: number): string {
  if (text.length <= chars) return text;
  const cut = text.slice(0, chars);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

/**
 * Spends one byte budget across the frames of a stream, in order.
 *
 * Capping each frame separately would bound a frame and not a trace:
 * MAX_FRAMES_PER_TRACE frames of MAX_CAPTURED_BYTES each is a limit only in
 * the sense that it is finite. The budget is shared instead, so the whole
 * frame array costs about what one body costs.
 *
 * Frames past the budget keep their event, id and timing and lose only their
 * payload, because the timing is the cheap half and the interesting one: it
 * is what says the first token took seven of the eight seconds.
 */
export function capFrameData<T extends { data: unknown }>(frames: T[], budgetBytes: number): { frames: T[]; truncated: boolean } {
  if (budgetBytes <= 0) return { frames, truncated: false };

  let spent = 0;
  let truncated = false;

  const capped = frames.map((frame) => {
    const remaining = budgetBytes - spent;
    const result = capCapturedBody(frame.data, Math.max(remaining, 1));

    if (result.truncated) truncated = true;
    spent += Math.min(sizeOf(result.value), Math.max(remaining, 1));

    return result.value === frame.data ? frame : { ...frame, data: result.value };
  });

  return { frames: capped, truncated };
}

function sizeOf(value: unknown): number {
  const serialized = safeStringify(value);
  return serialized === null ? 0 : Buffer.byteLength(serialized, 'utf-8');
}
