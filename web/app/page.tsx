'use client';

import { useEffect, useState } from 'react';
import TargetSidebar from '../components/TargetSidebar';
import AddTargetModal from '../components/AddTargetModal';
import TraceRow from '../components/TraceRow';
import TraceDetailModal from '../components/TraceDetailModal';
import { useBlackboxSocket } from '../lib/useBlackboxSocket';
import {
  createTarget,
  fetchTargets,
  fetchTraces,
  removeTarget,
  type Target,
  type Trace,
} from '../lib/api';

export default function Dashboard() {
  const [targets, setTargets] = useState<Target[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [traces, setTraces] = useState<Trace[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [openTrace, setOpenTrace] = useState<Trace | null>(null);

  useEffect(() => {
    fetchTargets().then((t) => {
      setTargets(t);
      if (t.length > 0) setSelectedId(t[0].id);
    });
  }, []);

  useEffect(() => {
    if (!selectedId) {
      setTraces([]);
      return;
    }
    fetchTraces(selectedId).then(setTraces);
  }, [selectedId]);

  useBlackboxSocket((trace) => {
    if (trace.targetId === selectedId) {
      setTraces((prev) => [trace, ...prev]);
    }
  });

  async function handleAdd(input: { name: string; targetUrl: string }) {
    const created = await createTarget(input);
    setTargets((prev) => [...prev, created]);
    setSelectedId(created.id);
  }

  async function handleRemove(id: string) {
    await removeTarget(id);
    setTargets((prev) => prev.filter((t) => t.id !== id));
    if (selectedId === id) setSelectedId(null);
  }

  const selectedTarget = targets.find((t) => t.id === selectedId) ?? null;
  const errorCount = traces.filter((t) => t.status === 'error').length;

  return (
    <main className="mx-auto flex min-h-screen max-w-5xl gap-8 px-6 py-12">
      <TargetSidebar
        targets={targets}
        selectedId={selectedId}
        onSelect={setSelectedId}
        onRemove={handleRemove}
        onAdd={() => setShowAdd(true)}
      />

      <div className="flex-1">
        <h1 className="text-xl font-medium text-gray-100">mcp-blackbox</h1>
        <p className="mt-1 font-mono text-sm text-gray-500">
          {selectedTarget
            ? `${selectedTarget.name} · ${traces.length} traces · ${errorCount} pinned`
            : 'select or add a target'}
        </p>

        <div className="mt-6 space-y-2">
          {selectedTarget && traces.length === 0 && (
            <p className="rounded-lg border border-dashed border-border px-5 py-8 text-center text-sm text-gray-500">
              no calls recorded yet — point a client at this target's proxy URL
            </p>
          )}
          {traces.map((trace) => (
            <TraceRow key={trace.id} trace={trace} onClick={() => setOpenTrace(trace)} />
          ))}
        </div>
      </div>

      {showAdd && <AddTargetModal onAdd={handleAdd} onClose={() => setShowAdd(false)} />}
      {openTrace && <TraceDetailModal trace={openTrace} onClose={() => setOpenTrace(null)} />}
    </main>
  );
}
