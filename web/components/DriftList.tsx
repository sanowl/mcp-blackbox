'use client';

import type { ToolDrift, ToolsReport } from '../lib/api';
import { formatDateTime, formatJson } from '../lib/format';

const KIND_LABELS: Record<ToolDrift['kind'], string> = {
  tool_added: 'added',
  tool_removed: 'removed',
  description_changed: 'description',
  schema_changed: 'schema',
};

export default function DriftList({ report }: { report: ToolsReport | null }) {
  const current = report?.current ?? null;
  const drifts = report?.drift ?? [];

  return (
    <div className="space-y-4">
      <div className="rounded-md border border-border px-4 py-3">
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm text-gray-100">Current tool contract</span>
          <span className="shrink-0 font-mono text-xs text-muted">
            {current ? `${current.toolCount} tools · ${formatDateTime(current.timestamp)}` : 'never captured'}
          </span>
        </div>

        {current ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {(current.tools ?? []).map((tool) => (
              <span
                key={tool.name}
                title={tool.description ?? undefined}
                className="rounded bg-surface-hover px-2 py-0.5 font-mono text-[11px] text-gray-300"
              >
                {tool.name}
              </span>
            ))}
          </div>
        ) : (
          <p className="mt-2 text-xs text-muted">
            proxy a <span className="font-mono">tools/list</span> call and the contract gets snapshotted automatically
          </p>
        )}

        {report && report.history.length > 1 && (
          <p className="mt-2 font-mono text-[10px] text-muted">
            {report.history.length} snapshots recorded · comparing against{' '}
            {report.previous ? formatDateTime(report.previous.timestamp) : 'nothing older'}
          </p>
        )}
      </div>

      {drifts.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-5 py-8 text-center text-sm text-muted">
          no drift detected — the tool contract has not changed since the previous snapshot
        </p>
      ) : (
        <div className="space-y-2">
          {drifts.map((drift, index) => (
            <div
              key={`${drift.kind}-${drift.toolName}-${index}`}
              className={`rounded-md border px-4 py-3 ${drift.breaking ? 'border-error/40 bg-error/5' : 'border-border'}`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-surface-hover px-1.5 py-0.5 font-mono text-[10px] uppercase text-gray-300">
                  {KIND_LABELS[drift.kind]}
                </span>
                <span className="font-mono text-xs text-gray-100">{drift.toolName}</span>
                {drift.breaking && (
                  <span className="rounded bg-error/15 px-1.5 py-0.5 font-mono text-[10px] uppercase text-error">
                    breaking
                  </span>
                )}
                {current && (
                  <span className="ml-auto font-mono text-[10px] text-muted">{formatDateTime(current.timestamp)}</span>
                )}
              </div>

              <p className="mt-1.5 text-xs text-gray-300">{drift.detail}</p>

              {drift.kind === 'schema_changed' && (
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <pre className="overflow-x-auto rounded border border-border bg-base p-2 font-mono text-[10px] text-error/80">
                    {formatJson(drift.before)}
                  </pre>
                  <pre className="overflow-x-auto rounded border border-border bg-base p-2 font-mono text-[10px] text-ok/80">
                    {formatJson(drift.after)}
                  </pre>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
