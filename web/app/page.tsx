'use client';

import { useCallback, useEffect, useState } from 'react';
import TargetSidebar from '../components/TargetSidebar';
import AddTargetModal from '../components/AddTargetModal';
import TraceRow from '../components/TraceRow';
import TraceDetailModal from '../components/TraceDetailModal';
import FilterBar from '../components/FilterBar';
import StatsPanel from '../components/StatsPanel';
import IncidentList from '../components/IncidentList';
import SessionList from '../components/SessionList';
import { useBlackboxSocket } from '../lib/useBlackboxSocket';
import {
  createTarget,
  fetchIncidents,
  fetchSessions,
  fetchStats,
  fetchTargets,
  fetchTrace,
  fetchTraces,
  matchesFilters,
  removeTarget,
  type Incident,
  type SessionSummary,
  type TargetStats,
  type Target,
  type Trace,
  type TraceFilters,
} from '../lib/api';

type View = 'traces' | 'incidents' | 'sessions';

export default function Dashboard() {
  const [targets, setTargets] = useState<Target[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [traces, setTraces] = useState<Trace[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [stats, setStats] = useState<TargetStats | null>(null);
  const [windowMinutes, setWindowMinutes] = useState(60);
  const [filters, setFilters] = useState<TraceFilters>({});
  const [view, setView] = useState<View>('traces');
  const [showAdd, setShowAdd] = useState(false);
  const [openTrace, setOpenTrace] = useState<Trace | null>(null);
  const [error, setError] = useState<string | null>(null);

  const report = (err: unknown) => setError((err as Error).message);

  useEffect(() => {
    fetchTargets()
      .then((loaded) => {
        setTargets(loaded);
        if (loaded.length > 0) setSelectedId(loaded[0].id);
      })
      .catch(report);
  }, []);

  const filterKey = JSON.stringify(filters);

  useEffect(() => {
    if (!selectedId) {
      setTraces([]);
      return;
    }
    fetchTraces(selectedId, JSON.parse(filterKey)).then(setTraces).catch(report);
  }, [selectedId, filterKey]);

  // Stats, incidents and sessions are rollups, so they are refetched when the
  // view or window changes rather than kept live off the socket: a count that
  // updates one call at a time invites you to watch it instead of read it.
  useEffect(() => {
    if (!selectedId) {
      setStats(null);
      return;
    }
    fetchStats(selectedId, windowMinutes).then(setStats).catch(report);
  }, [selectedId, windowMinutes, traces.length]);

  useEffect(() => {
    if (!selectedId || view !== 'incidents') return;
    fetchIncidents(selectedId).then(setIncidents).catch(report);
  }, [selectedId, view]);

  useEffect(() => {
    if (!selectedId || view !== 'sessions') return;
    fetchSessions(selectedId).then(setSessions).catch(report);
  }, [selectedId, view]);

  useBlackboxSocket(
    useCallback(
      (trace: Trace) => {
        // The feed carries every target's traffic, so a trace that does not
        // belong in the list on screen is dropped rather than prepended —
        // otherwise an active filter appears to stop working as soon as
        // traffic arrives.
        if (!matchesFilters(trace, selectedId, filters)) return;
        setTraces((prev) => [trace, ...prev]);
      },
      [selectedId, filterKey],
    ),
  );

  async function handleAdd(input: { name: string; targetUrl: string }) {
    const created = await createTarget(input);
    setTargets((prev) => [...prev, created]);
    setSelectedId(created.id);
  }

  async function handleRemove(id: string) {
    try {
      await removeTarget(id);
      setTargets((prev) => prev.filter((target) => target.id !== id));
      if (selectedId === id) setSelectedId(null);
    } catch (err) {
      report(err);
    }
  }

  function replaceTrace(updated: Trace) {
    setTraces((prev) => prev.map((trace) => (trace.id === updated.id ? updated : trace)));
    setOpenTrace(updated);
  }

  async function openById(traceId: string) {
    try {
      setOpenTrace(await fetchTrace(traceId));
    } catch (err) {
      report(err);
    }
  }

  function showSession(sessionId: string) {
    setFilters({ sessionId });
    setView('traces');
  }

  const selectedTarget = targets.find((target) => target.id === selectedId) ?? null;
  const pinnedCount = traces.filter((trace) => trace.pinned).length;

  return (
    <main className="mx-auto flex min-h-screen max-w-6xl gap-8 px-6 py-12">
      <TargetSidebar
        targets={targets}
        selectedId={selectedId}
        onSelect={setSelectedId}
        onRemove={handleRemove}
        onAdd={() => setShowAdd(true)}
      />

      <div className="min-w-0 flex-1">
        <h1 className="text-xl font-medium text-gray-100">mcp-blackbox</h1>
        <p className="mt-1 font-mono text-sm text-gray-500">
          {selectedTarget
            ? `${selectedTarget.name} · ${traces.length} traces · ${pinnedCount} pinned`
            : 'select or add a target'}
        </p>

        {error && (
          <div className="mt-4 flex items-center justify-between rounded-md border border-error/30 bg-error/10 px-3 py-2 text-sm text-error">
            <span className="min-w-0 truncate">{error}</span>
            <button onClick={() => setError(null)} className="ml-3 shrink-0 font-mono text-[11px]">
              dismiss
            </button>
          </div>
        )}

        {selectedTarget && (
          <>
            <div className="mt-6">
              <StatsPanel stats={stats} windowMinutes={windowMinutes} onWindowChange={setWindowMinutes} />
            </div>

            <div className="mt-6 flex items-center gap-1 border-b border-border">
              {(['traces', 'incidents', 'sessions'] as View[]).map((name) => (
                <button
                  key={name}
                  onClick={() => setView(name)}
                  className={`-mb-px border-b px-3 py-2 font-mono text-xs ${
                    view === name
                      ? 'border-gray-300 text-gray-100'
                      : 'border-transparent text-gray-600 hover:text-gray-400'
                  }`}
                >
                  {name}
                </button>
              ))}
            </div>
          </>
        )}

        {view === 'traces' && selectedTarget && (
          <>
            <div className="mt-4">
              <FilterBar filters={filters} onChange={setFilters} />
            </div>

            <div className="mt-4 space-y-2">
              {traces.length === 0 && (
                <p className="rounded-lg border border-dashed border-border px-5 py-8 text-center text-sm text-gray-500">
                  {Object.keys(filters).length > 0
                    ? 'no calls match these filters'
                    : "no calls recorded yet — point a client at this target's proxy URL"}
                </p>
              )}
              {traces.map((trace) => (
                <TraceRow key={trace.id} trace={trace} onClick={() => setOpenTrace(trace)} />
              ))}
            </div>
          </>
        )}

        {view === 'incidents' && selectedTarget && (
          <div className="mt-4">
            <IncidentList incidents={incidents} onOpenSample={openById} />
          </div>
        )}

        {view === 'sessions' && selectedTarget && (
          <div className="mt-4">
            <SessionList sessions={sessions} onOpen={showSession} />
          </div>
        )}
      </div>

      {showAdd && <AddTargetModal onAdd={handleAdd} onClose={() => setShowAdd(false)} />}
      {openTrace && (
        <TraceDetailModal trace={openTrace} onClose={() => setOpenTrace(null)} onUpdated={replaceTrace} />
      )}
    </main>
  );
}
