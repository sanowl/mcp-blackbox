'use client';

import { useState } from 'react';
import { replayTrace, setTracePinned, type ReplayOutcome, type Trace } from '../lib/api';
import { endpointOf, plural } from '../lib/format';

/**
 * Everything the API knows about one call. Pinning and replay live here
 * because this is where you are when you decide a trace is worth keeping, or
 * worth asking the target about again.
 */
export default function TraceDetailModal({
  trace,
  onClose,
  onUpdated,
}: {
  trace: Trace;
  onClose: () => void;
  onUpdated: (trace: Trace) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [replay, setReplay] = useState<ReplayOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function togglePin() {
    setBusy(true);
    setError(null);
    try {
      onUpdated(await setTracePinned(trace.id, !trace.pinned));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function runReplay(allowRedacted: boolean) {
    setBusy(true);
    setError(null);
    setReplay(null);
    try {
      setReplay(await replayTrace(trace.id, { allowRedacted }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-10 flex items-center justify-center bg-black/60 p-6" onClick={onClose}>
      <div
        className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-lg border border-border bg-surface p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-base font-medium text-gray-100">
              {trace.toolName ?? trace.rpcMethod ?? 'Call'}
              {trace.status === 'error' && <span className="ml-2 text-sm text-error">failed</span>}
              {trace.toolFailed && <span className="ml-2 text-sm text-pinned">tool failed</span>}
            </h2>
            <p className="mt-1 font-mono text-xs text-gray-500">
              {new Date(trace.timestamp).toLocaleString()} · {trace.latencyMs}ms
              {trace.ttfbMs !== null ? ` · ${trace.ttfbMs}ms to first byte` : ''}
              {trace.httpStatus !== null ? ` · HTTP ${trace.httpStatus}` : ''}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              onClick={togglePin}
              disabled={busy}
              className={`rounded-md border px-2.5 py-1 font-mono text-[11px] disabled:opacity-50 ${
                trace.pinned ? 'border-pinned/50 text-pinned' : 'border-border text-gray-400 hover:text-gray-200'
              }`}
            >
              {trace.pinned ? 'unpin' : 'pin'}
            </button>
            <button
              onClick={() => runReplay(false)}
              disabled={busy}
              className="rounded-md border border-border px-2.5 py-1 font-mono text-[11px] text-gray-400 hover:text-gray-200 disabled:opacity-50"
            >
              replay
            </button>
            <button onClick={onClose} className="text-sm text-gray-400 hover:text-gray-200">
              close
            </button>
          </div>
        </div>

        <Facts trace={trace} />

        {trace.errorDetail && (
          <p className="mt-3 rounded-md border border-error/30 bg-error/10 px-3 py-2 text-sm text-error">
            {trace.errorDetail}
            {trace.errorCode !== null && <span className="ml-2 font-mono text-xs">code {trace.errorCode}</span>}
          </p>
        )}

        {error && (
          <div className="mt-3 rounded-md border border-pinned/30 bg-pinned/10 px-3 py-2 text-sm text-pinned">
            {error}
            {/* A refused replay is the useful kind of error: it says exactly
                what is wrong, and the fix is one deliberate click. */}
            {error.includes('redacted') && (
              <button
                onClick={() => runReplay(true)}
                disabled={busy}
                className="ml-3 rounded border border-pinned/50 px-2 py-0.5 font-mono text-[11px] disabled:opacity-50"
              >
                replay anyway
              </button>
            )}
          </div>
        )}

        {replay && <ReplayResult outcome={replay} />}

        {trace.frames && trace.frames.length > 0 && (
          <Section
            title={`Stream — ${plural(trace.frameCount, 'frame')}${
              trace.frames.length < trace.frameCount ? `, ${trace.frames.length} kept` : ''
            }`}
          >
            <div className="space-y-1">
              {trace.frames.map((frame, index) => (
                <div key={index} className="flex gap-3 rounded border border-border bg-base px-2.5 py-1.5">
                  <span className="shrink-0 font-mono text-[11px] text-gray-600">+{frame.atMs}ms</span>
                  {frame.event && <span className="shrink-0 font-mono text-[11px] text-gray-500">{frame.event}</span>}
                  <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-gray-300">
                    {typeof frame.data === 'string' ? frame.data : JSON.stringify(frame.data)}
                  </span>
                </div>
              ))}
            </div>
          </Section>
        )}

        <Section title="Request">
          <Json value={trace.requestBody} />
        </Section>

        <Section title="Response">
          <Json value={trace.responseBody} />
        </Section>
      </div>
    </div>
  );
}

function Facts({ trace }: { trace: Trace }) {
  const facts: [string, string][] = [
    ['method', trace.rpcMethod ?? '—'],
    ['tool', trace.toolName ?? '—'],
    ['rpc id', trace.rpcId ?? '—'],
    ['session', trace.sessionId ?? '—'],
    ['endpoint', endpointOf(trace.requestMethod, trace.requestPath)],
    ['batch', String(trace.batchSize)],
  ];

  return (
    <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-3">
      {facts.map(([label, value]) => (
        <div key={label} className="flex min-w-0 justify-between gap-2 border-b border-border/50 py-1">
          <span className="font-mono text-[10px] uppercase tracking-wide text-gray-600">{label}</span>
          <span className="truncate font-mono text-[11px] text-gray-300">{value}</span>
        </div>
      ))}
    </div>
  );
}

function ReplayResult({ outcome }: { outcome: ReplayOutcome }) {
  return (
    <div
      className={`mt-4 rounded-md border px-3 py-2.5 ${
        outcome.identical ? 'border-ok/30 bg-ok/5' : 'border-pinned/30 bg-pinned/5'
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className={`font-mono text-xs ${outcome.identical ? 'text-ok' : 'text-pinned'}`}>
          {outcome.identical ? 'replay matched' : `${outcome.diff.changeCount} difference(s)`}
        </span>
        <span className="font-mono text-[11px] text-gray-500">
          {outcome.replay.httpStatus ?? '—'} · {outcome.replay.latencyMs}ms · was {outcome.original.latencyMs}ms
        </span>
        <span className="truncate font-mono text-[11px] text-gray-600">{outcome.replayedUrl}</span>
      </div>

      {outcome.replay.errorDetail && (
        <p className="mt-1.5 font-mono text-[11px] text-error">{outcome.replay.errorDetail}</p>
      )}

      {outcome.diff.changes.length > 0 && (
        <div className="mt-2 space-y-1">
          {outcome.diff.changes.map((change) => (
            <div key={change.path} className="rounded border border-border bg-base px-2 py-1 font-mono text-[11px]">
              <span className="text-gray-400">{change.path || '(whole body)'}</span>
              <span className="ml-2 text-gray-600">{change.kind}</span>
              <div className="mt-0.5 truncate">
                <span className="text-error">{preview(change.before)}</span>
                <span className="mx-1.5 text-gray-600">→</span>
                <span className="text-ok">{preview(change.after)}</span>
              </div>
            </div>
          ))}
          {outcome.diff.capped && (
            <p className="font-mono text-[10px] text-gray-600">
              showing {outcome.diff.changes.length} of {outcome.diff.changeCount}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-4">
      <h3 className="text-xs font-medium uppercase tracking-wide text-gray-500">{title}</h3>
      <div className="mt-2">{children}</div>
    </div>
  );
}

function Json({ value }: { value: unknown }) {
  return (
    <pre className="overflow-x-auto rounded-md border border-border bg-base p-3 font-mono text-xs text-gray-300">
      {value === null || value === undefined ? '(none)' : JSON.stringify(value, null, 2)}
    </pre>
  );
}

function preview(value: unknown): string {
  if (value === undefined) return '(absent)';
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > 120 ? `${text.slice(0, 120)}…` : text;
}
