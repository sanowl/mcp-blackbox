'use client';

import type { TargetStats } from '../lib/api';
import { ms, plural } from '../lib/format';

const WINDOWS = [
  { label: '15m', minutes: 15 },
  { label: '1h', minutes: 60 },
  { label: '24h', minutes: 1440 },
];

export default function StatsPanel({
  stats,
  windowMinutes,
  onWindowChange,
}: {
  stats: TargetStats | null;
  windowMinutes: number;
  onWindowChange: (minutes: number) => void;
}) {
  const overall = stats?.overall;

  return (
    <div className="rounded-md border border-border bg-surface px-4 py-3">
      <div className="flex items-center justify-between">
        <h3 className="font-mono text-[11px] uppercase tracking-wide text-gray-500">latency and failures</h3>
        <div className="flex gap-1">
          {WINDOWS.map((window) => (
            <button
              key={window.minutes}
              onClick={() => onWindowChange(window.minutes)}
              className={`rounded px-2 py-0.5 font-mono text-[11px] ${
                windowMinutes === window.minutes ? 'bg-base text-gray-200' : 'text-gray-600 hover:text-gray-400'
              }`}
            >
              {window.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3 grid grid-cols-3 gap-x-6 gap-y-2 sm:grid-cols-6">
        <Tile label="calls" value={overall ? String(overall.calls) : '—'} />
        <Tile
          label="error rate"
          value={overall ? `${(overall.errorRate * 100).toFixed(1)}%` : '—'}
          tone={overall && overall.errorRate > 0 ? 'error' : 'plain'}
        />
        <Tile
          label="tool failures"
          value={overall ? String(overall.toolFailures) : '—'}
          tone={overall && overall.toolFailures > 0 ? 'warn' : 'plain'}
        />
        <Tile label="p50" value={ms(overall?.p50)} />
        <Tile label="p95" value={ms(overall?.p95)} />
        <Tile label="p99" value={ms(overall?.p99)} />
      </div>

      {stats && stats.byTool.length > 0 && (
        <div className="mt-3 space-y-1 border-t border-border pt-3">
          {stats.byTool.slice(0, 6).map((tool) => (
            <div
              key={`${tool.rpcMethod}:${tool.toolName}`}
              className="flex items-center justify-between font-mono text-[11px]"
            >
              <span className="truncate text-gray-400">{tool.toolName ?? tool.rpcMethod ?? 'request'}</span>
              <span className="flex shrink-0 gap-3 text-gray-600">
                <span>{plural(tool.calls, 'call')}</span>
                <span className={tool.errors > 0 ? 'text-error' : ''}>{tool.errors} err</span>
                <span className={tool.toolFailures > 0 ? 'text-pinned' : ''}>{tool.toolFailures} tf</span>
                <span className="text-gray-400">p95 {ms(tool.p95)}</span>
              </span>
            </div>
          ))}
        </div>
      )}

      {/* The API sends this caveat with the numbers; passing it on rather than
          dropping it is the difference between a statistic and a claim. */}
      {stats && <p className="mt-3 border-t border-border pt-2 text-[10px] leading-relaxed text-gray-600">{stats.note}</p>}
    </div>
  );
}

function Tile({ label, value, tone = 'plain' }: { label: string; value: string; tone?: 'plain' | 'error' | 'warn' }) {
  const colour = tone === 'error' ? 'text-error' : tone === 'warn' ? 'text-pinned' : 'text-gray-100';

  return (
    <div>
      <div className="font-mono text-[10px] uppercase tracking-wide text-gray-600">{label}</div>
      <div className={`font-mono text-sm ${colour}`}>{value}</div>
    </div>
  );
}
