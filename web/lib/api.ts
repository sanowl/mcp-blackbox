const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3011';
const API_KEY = process.env.NEXT_PUBLIC_API_KEY ?? '';

export interface Target {
  id: string;
  name: string;
  targetUrl: string;
  createdAt: string;
}

export interface SseFrame {
  event?: string;
  id?: string;
  data: string;
  json?: unknown;
  byteOffset: number;
  atMs: number | null;
}

export interface Trace {
  id: string;
  targetId: string;
  httpMethod: string;
  requestBody: unknown;
  responseBody: unknown;
  requestHeaders: Record<string, string> | null;
  responseHeaders: Record<string, string> | null;
  status: 'ok' | 'error';
  httpStatus: number | null;
  latencyMs: number;
  errorDetail: string | null;
  pinned: boolean;
  rpcMethod: string | null;
  rpcId: string | null;
  toolName: string | null;
  errorCode: number | null;
  toolFailed: boolean;
  isNotification: boolean;
  batchSize: number;
  sessionId: string | null;
  protocolVersion: string | null;
  isStream: boolean;
  frames: SseFrame[] | null;
  ttfbMs: number | null;
  fingerprintHash: string | null;
  truncated: boolean;
  timestamp: string;
}

export type TraceSummary = Trace;

export interface NamedCount {
  name: string;
  count: number;
  errors: number;
}

export interface SeriesBucket {
  bucket: string;
  total: number;
  errors: number;
}

export interface Stats {
  targetId: string;
  window: string;
  total: number;
  errors: number;
  toolFailures: number;
  errorRate: number;
  latencyP50Ms: number;
  latencyP95Ms: number;
  latencyP99Ms: number;
  latencyMaxMs: number;
  streamedCalls: number;
  topMethods: NamedCount[];
  topTools: NamedCount[];
  firstSeen: string | null;
  lastSeen: string | null;
  series: SeriesBucket[];
}

export interface Issue {
  fingerprintHash: string;
  title: string;
  count: number;
  firstSeen: string;
  lastSeen: string;
  rpcMethod: string | null;
  toolName: string | null;
  errorCode: number | null;
  httpStatus: number | null;
  sampleTraceId: string;
  status: 'ok' | 'error';
}

export interface ToolDescriptor {
  name: string;
  description: string | null;
  inputSchema: unknown;
}

export interface ToolSnapshot {
  traceId: string;
  timestamp: string;
  hash: string;
  toolCount: number;
  tools?: ToolDescriptor[];
}

export interface ToolDrift {
  kind: 'tool_added' | 'tool_removed' | 'description_changed' | 'schema_changed';
  toolName: string;
  breaking: boolean;
  detail: string;
  before: unknown;
  after: unknown;
}

export interface ToolsReport {
  targetId: string;
  current: ToolSnapshot | null;
  previous: ToolSnapshot | null;
  drift: ToolDrift[];
  breaking: boolean;
  history: ToolSnapshot[];
}

export interface JsonDiffEntry {
  path: string;
  kind: 'added' | 'removed' | 'changed';
  before?: unknown;
  after?: unknown;
}

export interface DiffSummary {
  added: number;
  removed: number;
  changed: number;
  identical: boolean;
  truncated: boolean;
}

export interface DiffResult {
  entries: JsonDiffEntry[];
  summary: DiffSummary;
}

export interface TraceRef {
  id: string;
  timestamp: string;
  status: 'ok' | 'error';
  rpcMethod: string | null;
  toolName: string | null;
}

export interface TraceDiff {
  before: TraceRef;
  after: TraceRef;
  request: DiffResult;
  response: DiffResult;
}

export interface Health {
  status: string;
  version: string;
  uptimeSeconds: number;
  database: string;
  subscribers: number;
  droppedEvents: number;
}

export interface SchemaViolation {
  path: string;
  rule: string;
  detail: string;
}

export interface ConformanceFinding {
  traceId: string;
  timestamp: string;
  toolName: string;
  direction: 'arguments' | 'result';
  violations: SchemaViolation[];
}

export interface ConformanceToolSummary {
  name: string;
  calls: number;
  callsWithProblem: number;
  hasInputSchema: boolean;
  hasOutputSchema: boolean;
}

export interface ConformanceReport {
  targetId: string;
  callsChecked: number;
  callsWithProblem: number;
  findings: ConformanceFinding[];
  tools: ConformanceToolSummary[];
  undeclaredTools: string[];
  uncalledTools: string[];
  toolsAvailable: boolean;
}

export interface Replay {
  id: string;
  sourceTraceId: string;
  targetId: string;
  targetUrl: string;
  status: 'ok' | 'error';
  httpStatus: number | null;
  latencyMs: number;
  latencyDeltaMs: number | null;
  errorDetail: string | null;
  responseBody: unknown;
  diff: JsonDiffEntry[];
  diffSummary: DiffSummary;
  createdAt: string;
}

export interface TraceFilters {
  method?: string;
  tool?: string;
  status?: string;
  sessionId?: string;
  fingerprint?: string;
  search?: string;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  if (API_KEY) headers.authorization = `Bearer ${API_KEY}`;
  if (init.body) headers['content-type'] = 'application/json';

  const res = await fetch(`${API_URL}${path}`, { ...init, headers, cache: 'no-store' });

  if (!res.ok) {
    const detail = await res.json().catch(() => null);
    throw new Error(detail?.message ?? `${init.method ?? 'GET'} ${path} failed (${res.status})`);
  }

  return res.status === 204 ? (undefined as T) : res.json();
}

function query(params: Record<string, string | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, value);
  }
  const encoded = search.toString();
  return encoded ? `?${encoded}` : '';
}

export const fetchHealth = () => request<Health>('/health');

export const fetchTargets = () => request<Target[]>('/targets');

export const createTarget = (input: { name: string; targetUrl: string }) =>
  request<Target>('/targets', { method: 'POST', body: JSON.stringify(input) });

export const renameTarget = (id: string, name: string) =>
  request<Target>(`/targets/${id}`, { method: 'PATCH', body: JSON.stringify({ name }) });

export const removeTarget = (id: string) => request<void>(`/targets/${id}`, { method: 'DELETE' });

export const fetchTraces = (targetId: string, filters: TraceFilters = {}, limit?: number) =>
  request<TraceSummary[]>(
    `/traces${query({
      targetId,
      fields: 'summary',
      method: filters.method,
      tool: filters.tool,
      status: filters.status,
      sessionId: filters.sessionId,
      fingerprint: filters.fingerprint,
      q: filters.search,
      limit: limit === undefined ? undefined : String(limit),
    })}`,
  );

export const fetchTrace = (id: string) => request<Trace>(`/traces/${id}`);

export const setTracePinned = (id: string, pinned: boolean) =>
  request<Trace>(`/traces/${id}/pin`, { method: pinned ? 'POST' : 'DELETE' });

export const removeTrace = (id: string) => request<void>(`/traces/${id}`, { method: 'DELETE' });

export const diffTraces = (traceId: string, againstId: string) =>
  request<TraceDiff>(`/traces/${traceId}/diff${query({ against: againstId })}`);

export const fetchStats = (targetId: string, window?: string) =>
  request<Stats>(`/targets/${targetId}/stats${query({ window })}`);

export const fetchIssues = (targetId: string) => request<Issue[]>(`/targets/${targetId}/issues`);

export const fetchTools = (targetId: string) => request<ToolsReport>(`/targets/${targetId}/tools`);

export const fetchConformance = (targetId: string) =>
  request<ConformanceReport>(`/targets/${targetId}/conformance`);

export const fetchReplays = (traceId: string) => request<Replay[]>(`/traces/${traceId}/replays`);

export const replayTrace = (
  traceId: string,
  options: { targetUrl?: string; headers?: Record<string, string> } = {},
) => request<Replay>(`/traces/${traceId}/replay`, { method: 'POST', body: JSON.stringify(options) });

export const proxyUrlFor = (targetId: string) => `${API_URL}/t/${targetId}`;
