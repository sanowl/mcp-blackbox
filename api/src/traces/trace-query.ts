import { FindOptionsWhere, ILike } from 'typeorm';
import { Trace, TraceStatus } from './trace.entity';

export interface TraceFilters {
  targetId?: string;
  status?: string;
  method?: string;
  tool?: string;
  sessionId?: string;
  toolFailed?: string;
  fingerprint?: string;
  transport?: string;
  limit?: string;
}

export const DEFAULT_TRACE_LIMIT = 100;
export const MAX_TRACE_LIMIT = 500;

export function isTraceStatus(value: string): value is TraceStatus {
  return value === 'ok' || value === 'error';
}

export function readLimit(raw: string | undefined): number {
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) return DEFAULT_TRACE_LIMIT;
  return Math.min(parsed, MAX_TRACE_LIMIT);
}

/**
 * Turns query parameters into a TypeORM where clause. Only the decoded
 * columns are filterable — searching inside the stored bodies would mean
 * a jsonb scan per row, which is the thing the decoded columns exist to
 * avoid.
 */
export function buildTraceWhere(filters: TraceFilters): FindOptionsWhere<Trace> {
  const where: FindOptionsWhere<Trace> = {};

  if (filters.targetId) where.targetId = filters.targetId;
  if (filters.status && isTraceStatus(filters.status)) where.status = filters.status;
  if (filters.method) where.rpcMethod = filters.method;
  if (filters.sessionId) where.sessionId = filters.sessionId;
  if (filters.toolFailed === 'true') where.toolFailed = true;
  if (filters.transport) where.transport = filters.transport;
  if (filters.fingerprint) where.fingerprintHash = filters.fingerprint;

  if (filters.tool) {
    where.toolName = filters.tool.includes('*') ? ILike(filters.tool.replace(/\*/g, '%')) : filters.tool;
  }

  return where;
}
