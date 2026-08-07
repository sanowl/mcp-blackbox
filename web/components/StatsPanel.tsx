'use client';

import type { NamedCount, Stats } from '../lib/api';
import { formatMs } from '../lib/format';

function Tile({ label, value, tone }: { label: string; value: string; tone?: 'error' | 'muted' }) {
  return (
    <div className="rounded-md border border-border px-3 py-2">
      <div className="font-mono text-[10px] uppercase tracking-wide text-muted">{label}</div>
      <div className={`mt-1 font-mono text-lg ${tone === 'error' ? 'text-error' : 'text-gray-100'}`}>{value}</div>
    </div>
  );
}

function BreakdownTable({ title, rows, empty }: { title: string; rows: NamedCount[]; empty: string }) {
  return (
    <div className="rounded-md border border-border">
      <div className="border-b border-border px-3 py-2 font-mono text-[10px] uppercase tracking-wide text-muted">
        {title}
      </div>
      {rows.length === 0 ? (
        <p className="px-3 py-4 text-xs text-muted">{empty}</p>
      ) : (
        <table className="w-full text-left text-xs">
          <tbody className="font-mono text-gray-300">
            {rows.map((row) => {
              const rate = row.count === 0 ? 0 : row.errors / row.count;
              return (
                <tr key={row.name} className="border-t border-border first:border-t-0">
                  <td className="truncate px-3 py-1.5 text-gray-100">{row.name}</td>
                  <td className="px-3 py-1.5 text-right">{row.count}</td>
                  <td className={`px-3 py-1.5 text-right ${row.errors > 0 ? 'text-error' : 'text-muted'}`}>
                    {row.errors > 0 ? `${row.errors} (${Math.round(rate * 100)}%)` : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

function SeriesStrip({ stats }: { stats: Stats }) {
  const buckets = stats.series.slice(-60);
  const peak = Math.max(...buckets.map((b) => b.total), 1);

  return (
    <div className="rounded-md border border-border px-3 py-3">
      <div className="flex items-center justify-between">
        <span className="font-mono text-[10px] uppercase tracking-wide text-muted">
          calls over the last {stats.window}
        </span>
        <span className="flex items-center gap-3 font-mono text-[10px] text-muted">
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-sm bg-volume" />
            succeeded
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-sm bg-error" />
            failed
          </span>
        </span>
      </div>

      <div className="mt-3 flex h-24 items-end gap-px">
        {buckets.map((bucket) => {
          const succeeded = Math.max(bucket.total - bucket.errors, 0);
          const height = (bucket.total / peak) * 100;
          const errorShare = bucket.total === 0 ? 0 : (bucket.errors / bucket.total) * 100;

          return (
            <div key={bucket.bucket} className="group relative flex-1" style={{ height: `${Math.max(height, 2)}%` }}>
              <div className="flex h-full w-full flex-col justify-end overflow-hidden rounded-t-[3px]">
                {bucket.errors > 0 && <div className="w-full bg-error" style={{ height: `${errorShare}%` }} />}
                {succeeded > 0 && <div className="w-full flex-1 bg-volume" />}
              </div>

              <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded border border-border bg-surface px-2 py-1 font-mono text-[10px] text-gray-200 group-hover:block">
                <div>{new Date(bucket.bucket).toLocaleString()}</div>
                <div className="text-muted">
                  {bucket.total} calls
                  {bucket.errors > 0 && <span className="text-error"> · {bucket.errors} failed</span>}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function StatsPanel({ stats }: { stats: Stats | null }) {
  if (!stats || stats.total === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border px-5 py-8 text-center text-sm text-muted">
        no calls recorded in this window yet
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <Tile label="calls" value={String(stats.total)} />
        <Tile
          label="failed"
          value={stats.errors === 0 ? '0' : `${stats.errors} · ${Math.round(stats.errorRate * 100)}%`}
          tone={stats.errors > 0 ? 'error' : undefined}
        />
        <Tile label="p50" value={formatMs(Math.round(stats.latencyP50Ms))} />
        <Tile label="p95" value={formatMs(Math.round(stats.latencyP95Ms))} />
        <Tile label="p99" value={formatMs(Math.round(stats.latencyP99Ms))} />
        <Tile label="slowest" value={formatMs(stats.latencyMaxMs)} />
      </div>

      {stats.series.length > 0 && <SeriesStrip stats={stats} />}

      <div className="grid gap-3 lg:grid-cols-2">
        <BreakdownTable title="methods" rows={stats.topMethods} empty="no decoded JSON-RPC methods yet" />
        <BreakdownTable title="tools" rows={stats.topTools} empty="no tools/call traffic yet" />
      </div>

      {(stats.toolFailures > 0 || stats.streamedCalls > 0) && (
        <p className="font-mono text-[11px] text-muted">
          {stats.streamedCalls > 0 && <span>{stats.streamedCalls} streamed</span>}
          {stats.streamedCalls > 0 && stats.toolFailures > 0 && <span> · </span>}
          {stats.toolFailures > 0 && (
            <span className="text-pinned">
              {stats.toolFailures} returned a tool-level failure inside a successful response
            </span>
          )}
        </p>
      )}
    </div>
  );
}
