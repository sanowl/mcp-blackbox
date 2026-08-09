/**
 * Sessions, most recently active first.
 *
 * A session id already correlates the calls of one MCP conversation, and
 * /traces?sessionId=… already returns them — but only if you already know
 * which session to ask about. There was no way to find out, so the
 * correlation existed and was unreachable. This is the index into it:
 * which conversations happened, how long each ran, what it touched and
 * whether it went wrong.
 */
export const SESSIONS_SQL = `
  SELECT "sessionId",
         COUNT(*)::int                                                   AS calls,
         COUNT(*) FILTER (WHERE status = 'error')::int                   AS errors,
         COUNT(*) FILTER (WHERE "toolFailed" = true)::int                 AS "toolFailures",
         MIN(timestamp)                                                  AS "startedAt",
         MAX(timestamp)                                                  AS "lastSeen",
         (EXTRACT(EPOCH FROM (MAX(timestamp) - MIN(timestamp))) * 1000)::bigint AS "durationMs",
         ARRAY_REMOVE(ARRAY_AGG(DISTINCT "toolName"), NULL)              AS tools,
         ARRAY_REMOVE(ARRAY_AGG(DISTINCT "rpcMethod"), NULL)             AS methods
  FROM traces
  WHERE "targetId" = $1
    AND "sessionId" IS NOT NULL
  GROUP BY "sessionId"
  ORDER BY MAX(timestamp) DESC
  LIMIT $2
`;

export interface SessionSummary {
  sessionId: string;
  calls: number;
  errors: number;
  toolFailures: number;
  startedAt: Date | null;
  lastSeen: Date | null;
  durationMs: number;
  tools: string[];
  methods: string[];
}

export const DEFAULT_SESSION_LIMIT = 50;
export const MAX_SESSION_LIMIT = 500;

export function readSessionLimit(raw: string | undefined): number {
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) return DEFAULT_SESSION_LIMIT;
  return Math.min(parsed, MAX_SESSION_LIMIT);
}

export function toSessionSummary(row: Record<string, unknown>): SessionSummary {
  return {
    sessionId: String(row.sessionId),
    calls: count(row.calls),
    errors: count(row.errors),
    toolFailures: count(row.toolFailures),
    startedAt: date(row.startedAt),
    lastSeen: date(row.lastSeen),
    durationMs: count(row.durationMs),
    tools: strings(row.tools),
    methods: strings(row.methods),
  };
}

function count(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? Math.round(parsed) : 0;
}

function date(value: unknown): Date | null {
  if (value instanceof Date) return value;
  if (typeof value === 'string') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

/** ARRAY_REMOVE can still hand back an empty array, and a text[] arrives as string[]. */
function strings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}
