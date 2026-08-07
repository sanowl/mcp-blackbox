'use client';

import type { JsonDiffEntry } from '../lib/api';
import { formatJson } from '../lib/format';

const KIND_STYLES: Record<JsonDiffEntry['kind'], string> = {
  added: 'text-ok',
  removed: 'text-error',
  changed: 'text-pinned',
};

export default function DiffView({ diff }: { diff: JsonDiffEntry[] }) {
  if (diff.length === 0) {
    return <p className="text-xs text-ok">no structural differences</p>;
  }

  return (
    <div className="space-y-1.5">
      {diff.map((entry, i) => (
        <div key={`${entry.path}-${i}`} className="rounded-md border border-border bg-base p-2.5">
          <div className="flex items-center gap-2">
            <span className={`font-mono text-[10px] uppercase ${KIND_STYLES[entry.kind]}`}>{entry.kind}</span>
            <span className="truncate font-mono text-xs text-gray-300">{entry.path}</span>
          </div>

          {entry.kind !== 'added' && (
            <pre className="mt-1.5 overflow-x-auto font-mono text-[11px] text-error/80">- {formatJson(entry.before)}</pre>
          )}
          {entry.kind !== 'removed' && (
            <pre className="mt-1 overflow-x-auto font-mono text-[11px] text-ok/80">+ {formatJson(entry.after)}</pre>
          )}
        </div>
      ))}
    </div>
  );
}
