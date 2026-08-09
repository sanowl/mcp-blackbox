/**
 * Latency and failure rates per kind of call.
 *
 * Percentiles are computed in Postgres rather than in Node because the
 * alternative is pulling every latency across the wire to sort it, which
 * is the same mistake the retention sweep already had to be rewritten out
 * of.
 *
 * Percentiles come back as doubles and are rounded on the way out rather
 * than cast here. Postgres casts a float to int with round-half-to-even, so
 * a p50 of 50.5 would arrive as 50 while p50 of 51.5 arrived as 52 — one
 * rounding rule, applied in one place, is easier to defend than two.
 *
 * An important caveat that belongs next to the query rather than in a
 * README nobody reads: this describes the traces that are *retained*, not
 * every call that happened. Retention prunes for coverage, which
 * deliberately keeps rare shapes and drops routine ones, so an error rate
 * over a window longer than the retention horizon reads high. Inside the
 * window where nothing has been pruned yet it is exact.
 */
export const TOOL_STATS_SQL = `
  SELECT "rpcMethod",
         "toolName",
         COUNT(*)::int                                                            AS calls,
         COUNT(*) FILTER (WHERE status = 'error')::int                            AS errors,
         COUNT(*) FILTER (WHERE "toolFailed" = true)::int                          AS "toolFailures",
         PERCENTILE_CONT(0.5)  WITHIN GROUP (ORDER BY "latencyMs")                 AS p50,
         PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY "latencyMs")                 AS p95,
         PERCENTILE_CONT(0.99) WITHIN GROUP (ORDER BY "latencyMs")                 AS p99,
         MAX("latencyMs")::int                                                     AS "maxLatencyMs"
  FROM traces
  WHERE "targetId" = $1
    AND timestamp >= NOW() - ($2 || ' minutes')::interval
  GROUP BY "rpcMethod", "toolName"
  ORDER BY COUNT(*) DESC, "toolName" NULLS LAST
`;

export const OVERALL_STATS_SQL = `
  SELECT COUNT(*)::int                                                            AS calls,
         COUNT(*) FILTER (WHERE status = 'error')::int                            AS errors,
         COUNT(*) FILTER (WHERE "toolFailed" = true)::int                          AS "toolFailures",
         COUNT(DISTINCT "sessionId")::int                                          AS sessions,
         PERCENTILE_CONT(0.5)  WITHIN GROUP (ORDER BY "latencyMs")                 AS p50,
         PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY "latencyMs")                 AS p95,
         PERCENTILE_CONT(0.99) WITHIN GROUP (ORDER BY "latencyMs")                 AS p99,
         MAX("latencyMs")::int                                                     AS "maxLatencyMs"
  FROM traces
  WHERE "targetId" = $1
    AND timestamp >= NOW() - ($2 || ' minutes')::interval
`;

export interface CallStats {
  calls: number;
  errors: number;
  errorRate: number;
  toolFailures: number;
  p50: number | null;
  p95: number | null;
  p99: number | null;
  maxLatencyMs: number | null;
}

export interface ToolStats extends CallStats {
  rpcMethod: string | null;
  toolName: string | null;
}

export interface OverallStats extends CallStats {
  sessions: number;
}

export const DEFAULT_WINDOW_MINUTES = 60;
export const MAX_WINDOW_MINUTES = 60 * 24 * 30;

export function readWindowMinutes(raw: string | undefined): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_WINDOW_MINUTES;
  return Math.min(Math.floor(parsed), MAX_WINDOW_MINUTES);
}

/**
 * An empty window still returns a row — COUNT over no rows is 0 and the
 * percentiles are null — so the rate has to be guarded rather than
 * computed. Reporting 0 for "no calls at all" would read as "nothing is
 * failing", which is a different statement.
 */
export function errorRateOf(errors: number, calls: number): number {
  if (calls <= 0) return 0;
  return Math.round((errors / calls) * 10000) / 10000;
}

export function toCallStats(row: Record<string, unknown>): CallStats {
  const calls = int(row.calls) ?? 0;
  const errors = int(row.errors) ?? 0;

  return {
    calls,
    errors,
    errorRate: errorRateOf(errors, calls),
    toolFailures: int(row.toolFailures) ?? 0,
    p50: int(row.p50),
    p95: int(row.p95),
    p99: int(row.p99),
    maxLatencyMs: int(row.maxLatencyMs),
  };
}

export function toToolStats(row: Record<string, unknown>): ToolStats {
  return {
    rpcMethod: str(row.rpcMethod),
    toolName: str(row.toolName),
    ...toCallStats(row),
  };
}

export function toOverallStats(row: Record<string, unknown> | undefined): OverallStats {
  const base = toCallStats(row ?? {});
  return { ...base, sessions: int(row?.sessions) ?? 0 };
}

/**
 * node-postgres hands back int8 and numeric as strings to avoid losing
 * precision, so a count that grows past int4 would silently start
 * comparing as a string. Everything is normalised on the way out.
 */
function int(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round(parsed) : null;
}

function str(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}
