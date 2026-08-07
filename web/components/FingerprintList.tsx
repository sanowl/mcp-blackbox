'use client';

import type { Issue } from '../lib/api';
import { formatDateTime } from '../lib/format';

export default function FingerprintList({
  issues,
  onInspect,
  onOpenSample,
}: {
  issues: Issue[];
  onInspect: (hash: string) => void;
  onOpenSample: (traceId: string) => void;
}) {
  if (issues.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border px-5 py-8 text-center text-sm text-muted">
        no failures recorded — recurring errors get grouped here instead of flooding the trace list
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {issues.map((issue) => (
        <div key={issue.fingerprintHash} className="rounded-md border border-border px-4 py-3">
          <div className="flex items-start justify-between gap-3">
            <button
              onClick={() => onInspect(issue.fingerprintHash)}
              className="truncate text-left text-sm text-gray-100 hover:underline"
              title={issue.title}
            >
              {issue.title}
            </button>
            <span className="shrink-0 rounded bg-error/10 px-2 py-0.5 font-mono text-xs text-error">
              ×{issue.count}
            </span>
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-2 font-mono text-[10px] text-muted">
            {issue.toolName && <span className="rounded bg-surface-hover px-1.5 py-0.5">{issue.toolName}</span>}
            {issue.rpcMethod && <span className="rounded bg-surface-hover px-1.5 py-0.5">{issue.rpcMethod}</span>}
            {issue.errorCode !== null && <span className="rounded bg-surface-hover px-1.5 py-0.5">rpc {issue.errorCode}</span>}
            {issue.httpStatus !== null && <span className="rounded bg-surface-hover px-1.5 py-0.5">http {issue.httpStatus}</span>}
          </div>

          <div className="mt-2 flex items-center justify-between gap-3">
            <span className="truncate font-mono text-[11px] text-muted">
              first {formatDateTime(issue.firstSeen)} · last {formatDateTime(issue.lastSeen)}
            </span>
            <button
              onClick={() => onOpenSample(issue.sampleTraceId)}
              className="shrink-0 text-xs text-muted hover:text-gray-200"
            >
              open latest
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
