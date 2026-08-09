import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { OVERALL_STATS_SQL, OverallStats, TOOL_STATS_SQL, ToolStats, toOverallStats, toToolStats } from './stats-query';
import { SESSIONS_SQL, SessionSummary, toSessionSummary } from './sessions-query';

export interface TargetStats {
  targetId: string;
  windowMinutes: number;
  overall: OverallStats;
  byTool: ToolStats[];
  /**
   * Stats cover retained traces, not every call ever made. Retention prunes
   * for coverage, so a window longer than the retention horizon
   * over-represents rare shapes — including failures. Said in the payload
   * because a number without its caveat gets quoted without it.
   */
  note: string;
}

const RETENTION_CAVEAT =
  'Computed over retained traces. Retention prunes for coverage rather than recency, so a window longer than the retention horizon over-represents rare calls, failures included.';

@Injectable()
export class InsightsService {
  constructor(private readonly dataSource: DataSource) {}

  async statsFor(targetId: string, windowMinutes: number): Promise<TargetStats> {
    const [overallRows, toolRows] = await Promise.all([
      this.dataSource.query(OVERALL_STATS_SQL, [targetId, windowMinutes]),
      this.dataSource.query(TOOL_STATS_SQL, [targetId, windowMinutes]),
    ]);

    return {
      targetId,
      windowMinutes,
      overall: toOverallStats(rowsOf(overallRows)[0]),
      byTool: rowsOf(toolRows).map(toToolStats),
      note: RETENTION_CAVEAT,
    };
  }

  async sessionsFor(targetId: string, limit: number): Promise<SessionSummary[]> {
    const rows = await this.dataSource.query(SESSIONS_SQL, [targetId, limit]);
    return rowsOf(rows).map(toSessionSummary);
  }
}

/**
 * A SELECT comes back as a plain array of rows, but TypeORM answers other
 * commands with [rows, affectedCount] — so the shape is normalised rather
 * than assumed. Reading a tuple as rows is how the retention sweep ended up
 * reporting the same number every time it ran.
 */
function rowsOf(result: unknown): Record<string, unknown>[] {
  if (!Array.isArray(result)) return [];
  if (Array.isArray(result[0])) return result[0] as Record<string, unknown>[];
  return result as Record<string, unknown>[];
}
