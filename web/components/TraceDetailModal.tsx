'use client';

import { useEffect, useMemo, useState } from 'react';
import DiffView from './DiffView';
import Tabs from './Tabs';
import type { Replay, Trace, TraceDiff, TraceSummary } from '../lib/api';
import { diffTraces, fetchReplays, fetchTrace, replayTrace, setTracePinned } from '../lib/api';
import { callLabel, formatDateTime, formatJson, formatMs, formatTime } from '../lib/format';

type Pane = 'request' | 'response' | 'frames' | 'headers' | 'compare' | 'replay';

const PRE = 'mt-2 max-h-80 overflow-auto rounded-md border border-border bg-base p-3 font-mono text-xs text-gray-300';
const FIELD =
  'w-full rounded-md border border-border bg-base px-2.5 py-1.5 font-mono text-xs text-gray-100 outline-none focus:border-gray-500';

export default function TraceDetailModal({
  traceId,
  siblings,
  onClose,
  onPinChange,
}: {
  traceId: string;
  siblings: TraceSummary[];
  onClose: () => void;
  onPinChange?: (trace: Trace) => void;
}) {
  const [trace, setTrace] = useState<Trace | null>(null);
  const [pane, setPane] = useState<Pane>('request');
  const [againstId, setAgainstId] = useState('');
  const [diff, setDiff] = useState<TraceDiff | null>(null);
  const [comparing, setComparing] = useState(false);
  const [replays, setReplays] = useState<Replay[]>([]);
  const [replaying, setReplaying] = useState(false);
  const [replayUrl, setReplayUrl] = useState('');
  const [authHeader, setAuthHeader] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setTrace(null);
    setDiff(null);
    setAgainstId('');

    fetchTrace(traceId)
      .then((loaded) => live && setTrace(loaded))
      .catch((e) => live && setError(e.message));

    fetchReplays(traceId)
      .then((loaded) => live && setReplays(loaded))
      .catch(() => undefined);

    return () => {
      live = false;
    };
  }, [traceId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const comparable = useMemo(
    () => siblings.filter((candidate) => candidate.id !== traceId).slice(0, 100),
    [siblings, traceId],
  );

  async function runCompare(otherId: string) {
    setAgainstId(otherId);
    setDiff(null);
    if (!otherId) return;

    setComparing(true);
    setError(null);
    try {
      setDiff(await diffTraces(traceId, otherId));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setComparing(false);
    }
  }

  async function runReplay() {
    setReplaying(true);
    setError(null);
    try {
      const headers = authHeader ? { Authorization: authHeader } : undefined;
      const result = await replayTrace(traceId, { targetUrl: replayUrl || undefined, headers });
      setReplays((prev) => [result, ...prev]);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setReplaying(false);
    }
  }

  async function togglePin() {
    if (!trace) return;
    try {
      const updated = await setTracePinned(trace.id, !trace.pinned);
      setTrace(updated);
      onPinChange?.(updated);
    } catch (e: any) {
      setError(e.message);
    }
  }

  const panes: Pane[] = ['request', 'response'];
  if (trace?.isStream) panes.push('frames');
  panes.push('headers', 'compare', 'replay');

  return (
    <div className="fixed inset-0 z-10 flex items-center justify-center bg-black/60 p-6" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[85vh] w-full max-w-3xl flex-col rounded-lg border border-border bg-surface p-6"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="truncate text-base font-medium text-gray-100">{trace ? callLabel(trace) : 'Loading…'}</h2>
            {trace && (
              <p className="mt-1 font-mono text-xs text-muted">
                {formatDateTime(trace.timestamp)} · {formatMs(trace.latencyMs)}
                {trace.httpStatus !== null && ` · HTTP ${trace.httpStatus}`}
                {trace.isStream && trace.ttfbMs !== null && ` · ttfb ${formatMs(trace.ttfbMs)}`}
                {trace.batchSize > 1 && ` · batch of ${trace.batchSize}`}
                {trace.sessionId && ` · session ${trace.sessionId.slice(0, 12)}…`}
              </p>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-3">
            {trace && (
              <button
                onClick={togglePin}
                className={`text-xs ${trace.pinned ? 'text-pinned' : 'text-muted hover:text-gray-200'}`}
              >
                {trace.pinned ? 'unpin' : 'pin'}
              </button>
            )}
            <button onClick={onClose} className="text-sm text-muted hover:text-gray-200">
              close
            </button>
          </div>
        </div>

        {trace?.errorDetail && (
          <p className="mt-3 rounded-md border border-error/30 bg-error/10 px-3 py-2 text-sm text-error">
            {trace.errorDetail}
          </p>
        )}
        {trace?.toolFailed && (
          <p className="mt-2 font-mono text-[11px] text-pinned">
            the tool reported a failure inside an otherwise successful response
          </p>
        )}
        {trace?.truncated && (
          <p className="mt-2 font-mono text-[11px] text-pinned">
            body exceeded the capture budget — the client received it in full, the trace holds a prefix
          </p>
        )}
        {error && <p className="mt-3 text-xs text-error">{error}</p>}

        <div className="mt-4">
          <Tabs tabs={panes.map((id) => ({ id, label: id }))} active={pane} onSelect={setPane} />
        </div>

        <div className="mt-3 min-h-0 flex-1 overflow-y-auto">
          {!trace && <p className="text-xs text-muted">loading trace…</p>}

          {trace && pane === 'request' && <pre className={PRE}>{formatJson(trace.requestBody)}</pre>}
          {trace && pane === 'response' && <pre className={PRE}>{formatJson(trace.responseBody)}</pre>}

          {trace && pane === 'frames' && (
            <div className="space-y-1.5">
              {(trace.frames ?? []).map((frame, i) => (
                <div key={i} className="rounded-md border border-border bg-base p-2.5">
                  <div className="flex items-center gap-2 font-mono text-[10px] text-muted">
                    <span className="text-stream">{frame.event ?? 'message'}</span>
                    {frame.id && <span>id {frame.id}</span>}
                    {frame.atMs !== null && <span className="ml-auto">+{formatMs(frame.atMs)}</span>}
                  </div>
                  <pre className="mt-1.5 overflow-x-auto font-mono text-[11px] text-gray-300">
                    {formatJson(frame.json ?? frame.data)}
                  </pre>
                </div>
              ))}
              {(trace.frames ?? []).length === 0 && <p className="text-xs text-muted">no frames captured</p>}
            </div>
          )}

          {trace && pane === 'headers' && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <h3 className="font-mono text-[10px] uppercase tracking-wide text-muted">request</h3>
                <pre className={PRE}>{formatJson(trace.requestHeaders)}</pre>
              </div>
              <div>
                <h3 className="font-mono text-[10px] uppercase tracking-wide text-muted">response</h3>
                <pre className={PRE}>{formatJson(trace.responseHeaders)}</pre>
              </div>
            </div>
          )}

          {trace && pane === 'compare' && (
            <div className="space-y-3">
              <div className="rounded-md border border-border p-3">
                <p className="text-xs text-muted">
                  Diff this call against another recorded call on the same target — what changed between a run that
                  worked and one that didn&apos;t.
                </p>
                <select
                  value={againstId}
                  onChange={(e) => runCompare(e.target.value)}
                  className="mt-2 w-full rounded-md border border-border bg-base px-2.5 py-1.5 font-mono text-xs text-gray-100 outline-none focus:border-gray-500"
                >
                  <option value="">choose a call to compare against…</option>
                  {comparable.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {formatTime(candidate.timestamp)} · {callLabel(candidate)} · {candidate.status}
                    </option>
                  ))}
                </select>
                {comparable.length === 0 && (
                  <p className="mt-2 text-xs text-muted">no other calls loaded for this target yet</p>
                )}
              </div>

              {comparing && <p className="text-xs text-muted">diffing…</p>}

              {diff && (
                <div className="space-y-3">
                  <p className="font-mono text-[11px] text-muted">
                    comparing against {formatDateTime(diff.before.timestamp)} ({diff.before.status})
                  </p>

                  <div>
                    <h3 className="font-mono text-[10px] uppercase tracking-wide text-muted">request</h3>
                    <div className="mt-1.5">
                      {diff.request.summary.identical ? (
                        <p className="text-xs text-ok">both calls sent an identical request</p>
                      ) : (
                        <DiffView diff={diff.request.entries} />
                      )}
                    </div>
                  </div>

                  <div>
                    <h3 className="font-mono text-[10px] uppercase tracking-wide text-muted">response</h3>
                    <div className="mt-1.5">
                      {diff.response.summary.identical ? (
                        <p className="text-xs text-ok">both calls returned an identical response</p>
                      ) : (
                        <DiffView diff={diff.response.entries} />
                      )}
                    </div>
                  </div>

                  {(diff.request.summary.truncated || diff.response.summary.truncated) && (
                    <p className="font-mono text-[10px] text-pinned">diff truncated — too many differences to list</p>
                  )}
                </div>
              )}
            </div>
          )}
          {trace && pane === 'replay' && (
            <div className="space-y-3">
              <div className="rounded-md border border-border p-3">
                <p className="text-xs text-muted">
                  Re-fire this exact request and diff the response against what was recorded. Recorded credentials
                  were redacted, so supply a fresh Authorization header.
                </p>
                <div className="mt-2 space-y-2">
                  <input
                    value={replayUrl}
                    onChange={(e) => setReplayUrl(e.target.value)}
                    placeholder="override target URL (optional — e.g. staging)"
                    className={FIELD}
                  />
                  <input
                    value={authHeader}
                    onChange={(e) => setAuthHeader(e.target.value)}
                    placeholder="Authorization header"
                    className={FIELD}
                  />
                </div>
                <button
                  onClick={runReplay}
                  disabled={replaying}
                  className="mt-2 rounded-md bg-ok px-3 py-1.5 text-xs font-medium text-[#04342c] disabled:opacity-50"
                >
                  {replaying ? 'Replaying…' : 'Replay and diff'}
                </button>
              </div>

              {replays.length === 0 && !replaying && (
                <p className="text-xs text-muted">no replays of this call yet</p>
              )}

              {replays.map((entry) => (
                <div key={entry.id} className="rounded-md border border-border p-3">
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted">
                    <span className={entry.status === 'error' ? 'text-error' : 'text-ok'}>{entry.status}</span>
                    {entry.httpStatus !== null && <span>HTTP {entry.httpStatus}</span>}
                    <span>{formatMs(entry.latencyMs)}</span>
                    {entry.latencyDeltaMs !== null && (
                      <span className={entry.latencyDeltaMs > 0 ? 'text-pinned' : 'text-ok'}>
                        {entry.latencyDeltaMs > 0 ? '+' : ''}
                        {entry.latencyDeltaMs}ms vs recorded
                      </span>
                    )}
                    <span className="ml-auto">{formatDateTime(entry.createdAt)}</span>
                  </div>

                  {entry.errorDetail && <p className="mt-1.5 text-xs text-error">{entry.errorDetail}</p>}

                  <div className="mt-2">
                    {entry.diffSummary.identical ? (
                      <p className="text-xs text-ok">response is identical to the recorded call</p>
                    ) : (
                      <DiffView diff={entry.diff} />
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
