'use client';

import StatusDot from './StatusDot';
import type { Trace } from '../lib/api';

export default function TraceRow({ trace, onClick }: { trace: Trace; onClick: () => void }) {
  return (
    <div
      onClick={onClick}
      className="flex cursor-pointer items-center justify-between rounded-md border border-border px-4 py-2.5 hover:bg-surface-hover"
    >
      <div className="flex items-center gap-3">
        <StatusDot status={trace.status} pinned={trace.pinned} />
        <span className="font-mono text-xs text-gray-400">
          {new Date(trace.timestamp).toLocaleTimeString()}
        </span>
        {trace.errorDetail && <span className="text-xs text-error">{trace.errorDetail}</span>}
      </div>
      <span className="font-mono text-xs text-gray-500">{trace.latencyMs}ms</span>
    </div>
  );
}
