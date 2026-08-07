'use client';

import type { TraceFilters } from '../lib/api';

const INPUT = 'rounded-md border border-border bg-base px-2.5 py-1.5 text-xs text-gray-100 outline-none focus:border-gray-500';

export default function FilterBar({
  filters,
  methods,
  tools,
  onChange,
}: {
  filters: TraceFilters;
  methods: string[];
  tools: string[];
  onChange: (next: TraceFilters) => void;
}) {
  const set = (patch: Partial<TraceFilters>) => onChange({ ...filters, ...patch });
  const active = Object.values(filters).some((value) => value !== undefined && value !== '');

  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        value={filters.search ?? ''}
        onChange={(e) => set({ search: e.target.value })}
        placeholder="search payloads"
        className={`${INPUT} min-w-[180px] flex-1 font-mono`}
      />

      <select value={filters.method ?? ''} onChange={(e) => set({ method: e.target.value })} className={INPUT}>
        <option value="">all methods</option>
        {methods.map((method) => (
          <option key={method} value={method}>
            {method}
          </option>
        ))}
      </select>

      <select value={filters.tool ?? ''} onChange={(e) => set({ tool: e.target.value })} className={INPUT}>
        <option value="">all tools</option>
        {tools.map((tool) => (
          <option key={tool} value={tool}>
            {tool}
          </option>
        ))}
      </select>

      <select value={filters.status ?? ''} onChange={(e) => set({ status: e.target.value })} className={INPUT}>
        <option value="">any status</option>
        <option value="ok">ok</option>
        <option value="error">error</option>
      </select>

      {active && (
        <button onClick={() => onChange({})} className="text-xs text-muted hover:text-gray-200">
          clear
        </button>
      )}
    </div>
  );
}
