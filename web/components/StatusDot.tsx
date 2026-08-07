import type { TraceSummary } from '../lib/api';

export default function StatusDot({ trace }: { trace: Pick<TraceSummary, 'status' | 'pinned' | 'isStream'> }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`h-2 w-2 shrink-0 rounded-full ${trace.status === 'error' ? 'bg-error' : 'bg-ok'}`} />
      {trace.isStream && <span className="font-mono text-[10px] uppercase tracking-wide text-stream">sse</span>}
      {trace.pinned && <span className="font-mono text-[10px] uppercase tracking-wide text-pinned">pinned</span>}
    </span>
  );
}
