'use client';

import type { Trace } from '../lib/api';

export default function TraceDetailModal({ trace, onClose }: { trace: Trace; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-10 flex items-center justify-center bg-black/60 p-6">
      <div className="max-h-[80vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-border bg-surface p-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-medium text-gray-100">
              {trace.status === 'error' ? 'Failed call' : 'Successful call'}
            </h2>
            <p className="mt-1 font-mono text-xs text-gray-500">
              {new Date(trace.timestamp).toLocaleString()} · {trace.latencyMs}ms
              {trace.httpStatus != null ? ` · HTTP ${trace.httpStatus}` : ''}
            </p>
          </div>
          <button onClick={onClose} className="text-sm text-gray-400 hover:text-gray-200">
            close
          </button>
        </div>

        {trace.errorDetail && (
          <p className="mt-3 rounded-md border border-error/30 bg-error/10 px-3 py-2 text-sm text-error">
            {trace.errorDetail}
          </p>
        )}

        <div className="mt-4">
          <h3 className="text-xs font-medium uppercase tracking-wide text-gray-500">Request</h3>
          <pre className="mt-2 overflow-x-auto rounded-md border border-border bg-base p-3 font-mono text-xs text-gray-300">
            {JSON.stringify(trace.requestBody, null, 2)}
          </pre>
        </div>

        <div className="mt-4">
          <h3 className="text-xs font-medium uppercase tracking-wide text-gray-500">Response</h3>
          <pre className="mt-2 overflow-x-auto rounded-md border border-border bg-base p-3 font-mono text-xs text-gray-300">
            {JSON.stringify(trace.responseBody, null, 2)}
          </pre>
        </div>
      </div>
    </div>
  );
}
