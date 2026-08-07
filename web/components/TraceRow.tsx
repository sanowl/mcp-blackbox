'use client';

import StatusDot from './StatusDot';
import type { TraceSummary } from '../lib/api';
import { callLabel, formatMs, formatTime } from '../lib/format';

export default function TraceRow({ trace, onClick }: { trace: TraceSummary; onClick: () => void }) {
  return (
    <div
      onClick={onClick}
      className="flex cursor-pointer items-center justify-between gap-3 rounded-md border border-border px-4 py-2.5 hover:bg-surface-hover"
    >
      <div className="flex min-w-0 items-center gap-3">
        <StatusDot trace={trace} />
        <span className="shrink-0 font-mono text-xs text-muted">{formatTime(trace.timestamp)}</span>
        <span className="truncate font-mono text-xs text-gray-200">{callLabel(trace)}</span>
        {trace.errorDetail && <span className="truncate text-xs text-error">{trace.errorDetail}</span>}
      </div>

      <div className="flex shrink-0 items-center gap-3 font-mono text-xs text-muted">
        {trace.httpStatus !== null && <span>{trace.httpStatus}</span>}
        {trace.isStream && trace.ttfbMs !== null && <span title="time to first byte">ttfb {formatMs(trace.ttfbMs)}</span>}
        <span>{formatMs(trace.latencyMs)}</span>
      </div>
    </div>
  );
}
