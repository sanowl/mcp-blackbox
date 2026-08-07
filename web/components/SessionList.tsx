'use client';

import type { SessionSummary } from '../lib/sessions';
import { formatDateTime, formatDuration } from '../lib/format';

export default function SessionList({
  sessions,
  onSelect,
}: {
  sessions: SessionSummary[];
  onSelect: (sessionId: string) => void;
}) {
  if (sessions.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border px-5 py-8 text-center text-sm text-muted">
        no sessions yet — a session appears once the target returns an Mcp-Session-Id
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {sessions.map((session) => (
        <div
          key={session.sessionId}
          onClick={() => onSelect(session.sessionId)}
          className="cursor-pointer rounded-md border border-border px-4 py-3 hover:bg-surface-hover"
        >
          <div className="flex items-center justify-between gap-3">
            <span className="truncate font-mono text-xs text-gray-200">{session.sessionId}</span>
            <span className="shrink-0 font-mono text-xs text-muted">
              {session.calls} calls · {formatDuration(session.startedAt, session.endedAt)}
            </span>
          </div>

          <div className="mt-1.5 flex items-center gap-2">
            {session.errors > 0 && (
              <span className="rounded bg-error/10 px-1.5 py-0.5 font-mono text-[10px] text-error">
                {session.errors} failed
              </span>
            )}
            <span className="truncate font-mono text-[11px] text-muted">{session.methods.join(' → ')}</span>
          </div>

          <div className="mt-1 font-mono text-[10px] text-muted">{formatDateTime(session.startedAt)}</div>
        </div>
      ))}
    </div>
  );
}
