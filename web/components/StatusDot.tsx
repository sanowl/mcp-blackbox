export default function StatusDot({ status, pinned }: { status: 'ok' | 'error'; pinned: boolean }) {
  const color = status === 'error' ? 'bg-error' : 'bg-ok';
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`h-2 w-2 rounded-full ${color}`} />
      {pinned && <span className="text-[10px] font-mono uppercase tracking-wide text-pinned">pinned</span>}
    </span>
  );
}
