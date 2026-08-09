'use client';

import type { Incident } from '../lib/api';

/**
 * Failures grouped into incidents. The feed shows every failure, which is the
 * right thing for two of them and useless for two thousand — the same problem
 * repeating is one line with a count.
 */
export default function IncidentList({
  incidents,
  onOpenSample,
}: {
  incidents: Incident[];
  onOpenSample: (traceId: string) => void;
}) {
  if (incidents.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border px-5 py-8 text-center text-sm text-gray-500">
        nothing has failed on this target
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {incidents.map((incident) => (
        <div
          key={incident.hash}
          onClick={() => onOpenSample(incident.sampleTraceId)}
          className="cursor-pointer rounded-md border border-border px-4 py-3 hover:bg-surface-hover"
        >
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="truncate text-sm text-gray-200">{incident.title}</p>
              <p className="mt-1 font-mono text-[11px] text-gray-600">
                {incident.rpcMethod ?? 'request'}
                {incident.toolName ? ` · ${incident.toolName}` : ''}
                {incident.httpStatus !== null ? ` · HTTP ${incident.httpStatus}` : ''}
                {incident.errorCode !== null ? ` · code ${incident.errorCode}` : ''}
              </p>
            </div>

            <div className="shrink-0 text-right">
              <div className="font-mono text-sm text-error">×{incident.count}</div>
              <div className="font-mono text-[10px] text-gray-600">{span(incident)}</div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * "first seen … last seen" as a single phrase, because the useful question is
 * whether this is still happening, not when it started.
 */
function span(incident: Incident): string {
  const last = new Date(incident.lastSeen);
  const first = new Date(incident.firstSeen);
  const ongoing = incident.count > 1 && last.getTime() !== first.getTime();

  return ongoing ? `${first.toLocaleTimeString()} → ${last.toLocaleTimeString()}` : last.toLocaleTimeString();
}
