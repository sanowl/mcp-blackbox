'use client';

import type { TraceFilters } from '../lib/api';

const METHODS = ['tools/call', 'tools/list', 'resources/read', 'resources/list', 'prompts/get', 'initialize'];

/**
 * The query API has supported filtering since traces became queryable; the
 * dashboard offered none of it, so the only way to use the feature was curl.
 */
export default function FilterBar({
  filters,
  onChange,
  disabled,
}: {
  filters: TraceFilters;
  onChange: (filters: TraceFilters) => void;
  disabled?: boolean;
}) {
  const set = <K extends keyof TraceFilters>(key: K, value: TraceFilters[K]) => {
    const next = { ...filters };
    if (value === undefined || value === '' || value === false) delete next[key];
    else next[key] = value;
    onChange(next);
  };

  const active = Object.keys(filters).length > 0;

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-surface px-3 py-2">
      <select
        aria-label="status"
        disabled={disabled}
        value={filters.status ?? ''}
        onChange={(e) => set('status', (e.target.value || undefined) as TraceFilters['status'])}
        className="rounded border border-border bg-base px-2 py-1 font-mono text-[11px] text-gray-300"
      >
        <option value="">any status</option>
        <option value="ok">ok</option>
        <option value="error">error</option>
      </select>

      <select
        aria-label="method"
        disabled={disabled}
        value={filters.method ?? ''}
        onChange={(e) => set('method', e.target.value || undefined)}
        className="rounded border border-border bg-base px-2 py-1 font-mono text-[11px] text-gray-300"
      >
        <option value="">any method</option>
        {METHODS.map((method) => (
          <option key={method} value={method}>
            {method}
          </option>
        ))}
      </select>

      <input
        aria-label="tool"
        disabled={disabled}
        value={filters.tool ?? ''}
        onChange={(e) => set('tool', e.target.value || undefined)}
        placeholder="tool (search_* works)"
        className="w-44 rounded border border-border bg-base px-2 py-1 font-mono text-[11px] text-gray-300 placeholder:text-gray-600"
      />

      <input
        aria-label="session"
        disabled={disabled}
        value={filters.sessionId ?? ''}
        onChange={(e) => set('sessionId', e.target.value || undefined)}
        placeholder="session id"
        className="w-40 rounded border border-border bg-base px-2 py-1 font-mono text-[11px] text-gray-300 placeholder:text-gray-600"
      />

      <label className="flex cursor-pointer items-center gap-1.5 font-mono text-[11px] text-gray-400">
        <input
          type="checkbox"
          disabled={disabled}
          checked={filters.toolFailed ?? false}
          onChange={(e) => set('toolFailed', e.target.checked)}
          className="accent-pinned"
        />
        tool failed
      </label>

      {active && (
        <button onClick={() => onChange({})} className="ml-auto font-mono text-[11px] text-gray-500 hover:text-gray-300">
          clear
        </button>
      )}
    </div>
  );
}
