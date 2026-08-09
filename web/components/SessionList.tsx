'use client';

import type { SessionSummary } from '../lib/api';
import { plural } from '../lib/format';

export default function SessionList({
  sessions,
  onOpen,
}: {
  sessions: SessionSummary[];
  onOpen: (sessionId: string) => void;
}) {
  if (sessions.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border px-5 py-8 text-center text-sm text-gray-500">
        no sessions yet — a session appears once a client sends or is given an Mcp-Session-Id
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {sessions.map((session) => (
        <div
          key={session.sessionId}
          onClick={() => onOpen(session.sessionId)}
          className="cursor-pointer rounded-md border border-border px-4 py-3 hover:bg-surface-hover"
          title="show this session's calls"
        >
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="truncate font-mono text-xs text-gray-200">{session.sessionId}</p>
              <p className="mt-1 truncate font-mono text-[11px] text-gray-600">
                {session.tools.length > 0 ? session.tools.join(', ') : session.methods.join(', ') || 'no calls'}
              </p>
            </div>

            <div className="flex shrink-0 gap-4 font-mono text-[11px]">
              <span className="text-gray-400">{plural(session.calls, 'call')}</span>
              {session.errors > 0 && <span className="text-error">{session.errors} failed</span>}
              {session.toolFailures > 0 && <span className="text-pinned">{session.toolFailures} tool failed</span>}
              <span className="text-gray-600">{duration(session.durationMs)}</span>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/** A single-call session lasted no time at all, and saying "0ms" invites the reader to wonder why. */
function duration(ms: number): string {
  if (ms <= 0) return 'one call';
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.round(ms / 60_000)}m`;
}
