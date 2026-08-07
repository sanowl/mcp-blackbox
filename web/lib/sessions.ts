import type { TraceSummary } from './api';

export interface SessionSummary {
  sessionId: string;
  calls: number;
  errors: number;
  startedAt: string;
  endedAt: string;
  methods: string[];
}

export function summariseSessions(traces: TraceSummary[]): SessionSummary[] {
  const bySession = new Map<string, TraceSummary[]>();

  for (const trace of traces) {
    if (!trace.sessionId) continue;
    const existing = bySession.get(trace.sessionId);
    if (existing) existing.push(trace);
    else bySession.set(trace.sessionId, [trace]);
  }

  const summaries: SessionSummary[] = [];

  bySession.forEach((calls, sessionId) => {
    const ordered = [...calls].sort((a, b) => a.timestamp.localeCompare(b.timestamp));

    summaries.push({
      sessionId,
      calls: ordered.length,
      errors: ordered.filter((trace) => trace.status === 'error').length,
      startedAt: ordered[0].timestamp,
      endedAt: ordered[ordered.length - 1].timestamp,
      methods: distinctMethods(ordered),
    });
  });

  return summaries.sort((a, b) => b.endedAt.localeCompare(a.endedAt));
}

function distinctMethods(traces: TraceSummary[]): string[] {
  const methods: string[] = [];

  for (const trace of traces) {
    const label = trace.toolName ? `tools/call:${trace.toolName}` : trace.rpcMethod;
    if (label && methods[methods.length - 1] !== label) methods.push(label);
  }

  return methods;
}
