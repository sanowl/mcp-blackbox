'use client';

import StatusDot from './StatusDot';
import type { Trace } from '../lib/api';
import { plural } from '../lib/format';

/**
 * A row used to say only when a call happened and how long it took, which is
 * the one thing you can see from the timestamp anyway. What identifies a call
 * is its method and tool, and what makes it interesting is the ways it can
 * have failed while still returning 200.
 */
export default function TraceRow({ trace, onClick }: { trace: Trace; onClick: () => void }) {
  return (
    <div
      onClick={onClick}
      className="flex cursor-pointer items-center justify-between gap-3 rounded-md border border-border px-4 py-2.5 hover:bg-surface-hover"
    >
      <div className="flex min-w-0 items-center gap-3">
        <StatusDot status={trace.status} pinned={trace.pinned} />
        <span className="shrink-0 font-mono text-xs text-gray-500">
          {new Date(trace.timestamp).toLocaleTimeString()}
        </span>
        <span className="truncate font-mono text-xs text-gray-200">{describe(trace)}</span>
        {trace.toolFailed && <Badge tone="pinned">tool failed</Badge>}
        {trace.truncated && <Badge tone="muted">truncated</Badge>}
        {trace.frameCount > 0 && <Badge tone="muted">{plural(trace.frameCount, 'frame')}</Badge>}
        {trace.errorDetail && <span className="truncate text-xs text-error">{trace.errorDetail}</span>}
      </div>

      <div className="flex shrink-0 items-center gap-3 font-mono text-xs text-gray-500">
        {trace.httpStatus !== null && <span className={statusColour(trace.httpStatus)}>{trace.httpStatus}</span>}
        {trace.ttfbMs !== null && trace.frameCount > 0 && <span title="time to first byte">{trace.ttfbMs}ms ttfb</span>}
        <span className="text-gray-400">{trace.latencyMs}ms</span>
      </div>
    </div>
  );
}

/** What this call was, in the order you would say it out loud. */
function describe(trace: Trace): string {
  const subject = trace.toolName ?? trace.rpcMethod ?? trace.requestPath ?? 'request';
  const method = trace.toolName && trace.rpcMethod ? `${trace.rpcMethod} ` : '';
  const batch = trace.batchSize > 1 ? ` ×${trace.batchSize}` : '';
  const notification = trace.isNotification ? ' (notification)' : '';

  return `${method}${subject}${batch}${notification}`;
}

function statusColour(httpStatus: number): string {
  if (httpStatus >= 500) return 'text-error';
  if (httpStatus >= 400) return 'text-pinned';
  if (httpStatus >= 300) return 'text-gray-400';
  return 'text-gray-600';
}

function Badge({ tone, children }: { tone: 'pinned' | 'muted'; children: React.ReactNode }) {
  const colour = tone === 'pinned' ? 'border-pinned/40 text-pinned' : 'border-border text-gray-500';
  return (
    <span className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wide ${colour}`}>
      {children}
    </span>
  );
}
