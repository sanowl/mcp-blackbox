'use client';

import type { Target } from '../lib/api';
import { proxyUrlFor } from '../lib/api';

export default function TargetSidebar({
  targets,
  selectedId,
  onSelect,
  onRemove,
  onAdd,
}: {
  targets: Target[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
  onAdd: () => void;
}) {
  return (
    <aside className="w-72 shrink-0 border-r border-border pr-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium text-muted">targets</h2>
        <button onClick={onAdd} className="rounded-md bg-ok px-2.5 py-1 text-xs font-medium text-[#04342c]">
          + add
        </button>
      </div>

      <div className="mt-4 space-y-1">
        {targets.length === 0 && (
          <p className="text-xs text-muted">register the MCP server you want recorded</p>
        )}
        {targets.map((target) => (
          <div
            key={target.id}
            onClick={() => onSelect(target.id)}
            className={`group cursor-pointer rounded-md px-3 py-2.5 ${
              selectedId === target.id ? 'bg-surface' : 'hover:bg-surface-hover'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="truncate text-sm text-gray-100">{target.name}</span>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove(target.id);
                }}
                className="hidden shrink-0 text-xs text-muted hover:text-error group-hover:inline"
              >
                remove
              </button>
            </div>
            <div className="mt-1 truncate font-mono text-[11px] text-muted">{target.targetUrl}</div>
            {selectedId === target.id && (
              <div className="mt-2 rounded border border-border bg-base px-2 py-1.5 font-mono text-[10px] text-muted">
                point your client at
                <div className="mt-0.5 break-all text-gray-400">{proxyUrlFor(target.id)}</div>
              </div>
            )}
          </div>
        ))}
      </div>
    </aside>
  );
}
