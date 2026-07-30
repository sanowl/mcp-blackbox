'use client';

import { useState } from 'react';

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

  async function handleSubmit() {
    if (!name || !targetUrl) return;
    setSubmitting(true);
    try {
      await onAdd({ name, targetUrl });
      onClose();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-10 flex items-center justify-center bg-black/60">
      <div className="w-full max-w-sm rounded-lg border border-border bg-surface p-6">
        <h2 className="text-base font-medium text-gray-100">Register a target</h2>
        <p className="mt-1 text-xs text-gray-500">The real MCP server whose traffic you want recorded.</p>
        <div className="mt-4 space-y-3">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Name"
            className="w-full rounded-md border border-border bg-base px-3 py-2 text-sm text-gray-100 outline-none focus:border-gray-500"
          />
          <input
            value={targetUrl}
            onChange={(e) => setTargetUrl(e.target.value)}
            placeholder="https://your-real-mcp-server.example.com/mcp"
            className="w-full rounded-md border border-border bg-base px-3 py-2 font-mono text-sm text-gray-100 outline-none focus:border-gray-500"
          />
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onClose} className="rounded-md px-3 py-1.5 text-sm text-gray-400 hover:text-gray-200">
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
