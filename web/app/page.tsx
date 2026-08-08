'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import TargetSidebar from '../components/TargetSidebar';
import AddTargetModal from '../components/AddTargetModal';
import TraceRow from '../components/TraceRow';
import TraceDetailModal from '../components/TraceDetailModal';
import FilterBar from '../components/FilterBar';
import Tabs from '../components/Tabs';
import SessionList from '../components/SessionList';
import FingerprintList from '../components/FingerprintList';
import DriftList from '../components/DriftList';
import StatsPanel from '../components/StatsPanel';
import ConformancePanel from '../components/ConformancePanel';
import { useBlackboxSocket } from '../lib/useBlackboxSocket';
import { summariseSessions } from '../lib/sessions';
import {
  createTarget,
  fetchConformance,
  fetchIssues,
  fetchStats,
  fetchTargets,
  fetchTools,
  fetchTraces,
  removeTarget,
  type ConformanceReport,
  type Issue,
  type Stats,
  type Target,
  type ToolsReport,
  type TraceFilters,
  type TraceSummary,
} from '../lib/api';

type Tab = 'traces' | 'sessions' | 'errors' | 'drift' | 'schema' | 'stats';

const SESSION_SAMPLE = 500;

export default function Dashboard() {
  const [targets, setTargets] = useState<Target[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('traces');
  const [filters, setFilters] = useState<TraceFilters>({});

  const [traces, setTraces] = useState<TraceSummary[]>([]);
  const [sessionTraces, setSessionTraces] = useState<TraceSummary[]>([]);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [tools, setTools] = useState<ToolsReport | null>(null);
  const [conformance, setConformance] = useState<ConformanceReport | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);

  const [openTraceId, setOpenTraceId] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [live, setLive] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const report = useCallback((e: unknown) => setError(e instanceof Error ? e.message : String(e)), []);

  useEffect(() => {
    fetchTargets()
      .then((loaded) => {
        setTargets(loaded);
        if (loaded.length > 0) setSelectedId((current) => current ?? loaded[0].id);
      })
      .catch(report);
  }, [report]);

  useEffect(() => {
    setFilters({});
    setTab('traces');
    setStats(null);
    setIssues([]);
    setTools(null);
    setConformance(null);
  }, [selectedId]);

  const reloadStats = useCallback(() => {
    if (!selectedId) return;
    fetchStats(selectedId).then(setStats).catch(report);
  }, [selectedId, report]);

  useEffect(() => {
    if (!selectedId) {
      setTraces([]);
      return;
    }

    const timer = setTimeout(
      () => {
        fetchTraces(selectedId, filters).then(setTraces).catch(report);
      },
      filters.search ? 250 : 0,
    );

    return () => clearTimeout(timer);
  }, [selectedId, filters, report]);

  useEffect(() => {
    reloadStats();
  }, [reloadStats]);

  useEffect(() => {
    if (!selectedId) return;

    if (tab === 'sessions') {
      fetchTraces(selectedId, {}, SESSION_SAMPLE).then(setSessionTraces).catch(report);
    }
    if (tab === 'errors') {
      fetchIssues(selectedId).then(setIssues).catch(report);
    }
    if (tab === 'drift') {
      fetchTools(selectedId).then(setTools).catch(report);
    }
    if (tab === 'schema') {
      fetchConformance(selectedId).then(setConformance).catch(report);
    }
    if (tab === 'stats') {
      reloadStats();
    }
  }, [selectedId, tab, reloadStats, report]);

  useBlackboxSocket(selectedId, {
    onStatusChange: setLive,
    onTrace: (trace) => {
      if (trace.targetId !== selectedId) return;
      if (filters.search) return;
      if (filters.method && trace.rpcMethod !== filters.method) return;
      if (filters.tool && trace.toolName !== filters.tool) return;
      if (filters.status && trace.status !== filters.status) return;
      if (filters.sessionId && trace.sessionId !== filters.sessionId) return;
      if (filters.fingerprint && trace.fingerprintHash !== filters.fingerprint) return;
      setTraces((prev) => [trace, ...prev].slice(0, SESSION_SAMPLE));
    },
    onTraceUpdated: (trace) => {
      setTraces((prev) => prev.map((existing) => (existing.id === trace.id ? trace : existing)));
    },
  });

  async function handleAdd(input: { name: string; targetUrl: string }) {
    const created = await createTarget(input);
    setTargets((prev) => [...prev, created]);
    setSelectedId(created.id);
  }

  async function handleRemove(id: string) {
    try {
      await removeTarget(id);
      setTargets((prev) => prev.filter((t) => t.id !== id));
      if (selectedId === id) setSelectedId(null);
    } catch (e) {
      report(e);
    }
  }

  function drillInto(patch: TraceFilters) {
    setFilters(patch);
    setTab('traces');
  }

  const selectedTarget = targets.find((t) => t.id === selectedId) ?? null;
  const sessions = useMemo(() => summariseSessions(sessionTraces), [sessionTraces]);
  const methods = useMemo(() => (stats?.topMethods ?? []).map((entry) => entry.name), [stats]);
  const toolNames = useMemo(() => (stats?.topTools ?? []).map((entry) => entry.name), [stats]);
  const breaking = tools?.breaking ? tools.drift.filter((d) => d.breaking).length : 0;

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
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-xl font-medium text-gray-100">mcp-blackbox</h1>
          {selectedTarget && (
            <span className="flex shrink-0 items-center gap-1.5 font-mono text-[10px] uppercase tracking-wide text-muted">
              <span className={`h-1.5 w-1.5 rounded-full ${live ? 'bg-ok' : 'bg-muted'}`} />
              {live ? 'live' : 'offline'}
            </span>
          )}
        </div>

        <p className="mt-1 font-mono text-sm text-muted">
          {selectedTarget
            ? `${selectedTarget.name} · ${stats?.total ?? 0} calls · ${stats?.errors ?? 0} failed`
            : 'select or add a target'}
        </p>

        {error && (
          <p className="mt-4 flex items-center justify-between gap-3 rounded-md border border-error/30 bg-error/10 px-3 py-2 text-sm text-error">
            <span className="truncate">{error}</span>
            <button onClick={() => setError(null)} className="shrink-0 text-xs hover:text-gray-200">
              dismiss
            </button>
          </p>
        )}

        {selectedTarget && (
          <>
            <div className="mt-6">
              <Tabs
                active={tab}
                onSelect={setTab}
                tabs={[
                  { id: 'traces', label: 'traces' },
                  { id: 'sessions', label: 'sessions' },
                  { id: 'errors', label: 'errors', badge: issues.length },
                  { id: 'drift', label: 'drift', badge: breaking },
                  { id: 'schema', label: 'schema', badge: conformance?.callsWithProblem ?? 0 },
                  { id: 'stats', label: 'stats' },
                ]}
              />
            </div>

            <div className="mt-4">
              {tab === 'traces' && (
                <div className="space-y-3">
                  <FilterBar filters={filters} methods={methods} tools={toolNames} onChange={setFilters} />

                  <div className="space-y-2">
                    {traces.length === 0 && (
                      <p className="rounded-lg border border-dashed border-border px-5 py-8 text-center text-sm text-muted">
                        no calls match — point a client at this target&apos;s proxy URL
                      </p>
                    )}
                    {traces.map((trace) => (
                      <TraceRow key={trace.id} trace={trace} onClick={() => setOpenTraceId(trace.id)} />
                    ))}
                  </div>
                </div>
              )}

              {tab === 'sessions' && (
                <SessionList sessions={sessions} onSelect={(sessionId) => drillInto({ sessionId })} />
              )}

              {tab === 'errors' && (
                <FingerprintList
                  issues={issues}
                  onInspect={(fingerprint) => drillInto({ fingerprint })}
                  onOpenSample={setOpenTraceId}
                />
              )}

              {tab === 'drift' && <DriftList report={tools} />}

              {tab === 'schema' && (
                <ConformancePanel
                  report={conformance}
                  onOpenTrace={setOpenTraceId}
                  onInspectTool={(toolName) => drillInto({ tool: toolName })}
                />
              )}

              {tab === 'stats' && <StatsPanel stats={stats} />}
            </div>
          </>
        )}
      </div>

      {showAdd && <AddTargetModal onAdd={handleAdd} onClose={() => setShowAdd(false)} />}
      {openTraceId && (
        <TraceDetailModal
          traceId={openTraceId}
          siblings={traces}
          onClose={() => setOpenTraceId(null)}
          onPinChange={(updated) =>
            setTraces((prev) => prev.map((t) => (t.id === updated.id ? { ...t, pinned: updated.pinned } : t)))
          }
        />
      )}
    </main>
  );
}
