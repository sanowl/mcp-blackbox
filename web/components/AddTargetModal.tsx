'use client';

import { useState } from 'react';

const INPUT =
  'w-full rounded-md border border-border bg-base px-3 py-2 text-sm text-gray-100 outline-none focus:border-gray-500';

export default function AddTargetModal({
  onAdd,
  onClose,
}: {
  onAdd: (input: { name: string; targetUrl: string }) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [targetUrl, setTargetUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit() {
    if (!name || !targetUrl) return;
    setSubmitting(true);
    setError(null);
    try {
      await onAdd({ name, targetUrl });
      onClose();
    } catch (e: any) {
      setError(e.message ?? 'Failed to add target');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-10 flex items-center justify-center bg-black/60 p-6" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-sm rounded-lg border border-border bg-surface p-6">
        <h2 className="text-base font-medium text-gray-100">Register a target</h2>
        <p className="mt-1 text-xs text-muted">The real MCP server whose traffic you want recorded.</p>

        <div className="mt-4 space-y-3">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleSubmit()}
            placeholder="Name"
            className={INPUT}
          />
          <input
            value={targetUrl}
            onChange={(e) => setTargetUrl(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleSubmit()}
            placeholder="https://your-real-mcp-server.example.com/mcp"
            className={`${INPUT} font-mono`}
          />
          <p className="font-mono text-[10px] text-muted">
            credentials and secrets are redacted before anything is stored — configure extra keys and paths with
            REDACT_KEYS / REDACT_PATHS
          </p>
        </div>

        {error && (
          <p className="mt-3 rounded-md border border-error/30 bg-error/10 px-3 py-2 text-xs text-error">{error}</p>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onClose} className="rounded-md px-3 py-1.5 text-sm text-muted hover:text-gray-200">
            Cancel
          </button>
          <button
            onClick={handleSubmit}
            disabled={submitting || !name || !targetUrl}
            className="rounded-md bg-ok px-3 py-1.5 text-sm font-medium text-[#04342c] disabled:opacity-50"
          >
            {submitting ? 'Adding…' : 'Register'}
          </button>
        </div>
      </div>
    </div>
  );
}
