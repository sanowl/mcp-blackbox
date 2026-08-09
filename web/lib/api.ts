const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3011';

export interface Target {
  id: string;
  name: string;
  targetUrl: string;
  createdAt: string;
}

/** One event of a streamed response, with the millisecond it arrived at. */
export interface StoredFrame {
  event: string | null;
  id: string | null;
  atMs: number;
  data: unknown;
}

export interface Trace {
  id: string;
  targetId: string;
  requestBody: unknown;
  responseBody: unknown;
  status: 'ok' | 'error';
  httpStatus: number | null;
  latencyMs: number;
  errorDetail: string | null;
  pinned: boolean;

  // Decoded off the JSON-RPC envelope when the trace was recorded. The
  // dashboard had none of these, so a row could only ever say "a call
  // happened at 12:04 and took 40ms" — the API has known which call since
  // the decoding work landed.
  rpcMethod: string | null;
  rpcId: string | null;
  toolName: string | null;
  errorCode: number | null;
  toolFailed: boolean;
  isNotification: boolean;
  batchSize: number;
  sessionId: string | null;
  fingerprintHash: string | null;

  requestPath: string | null;
  requestMethod: string;

  frames: StoredFrame[] | null;
  frameCount: number;
  ttfbMs: number | null;
  truncated: boolean;

  timestamp: string;
}

export interface TraceFilters {
  status?: 'ok' | 'error';
  method?: string;
  tool?: string;
  sessionId?: string;
  toolFailed?: boolean;
  limit?: number;
}

export interface Incident {
  hash: string;
  count: number;
  firstSeen: string;
  lastSeen: string;
  sampleTraceId: string;
  rpcMethod: string | null;
  toolName: string | null;
  errorCode: number | null;
  httpStatus: number | null;
  title: string;
}

export interface CallStats {
  calls: number;
  errors: number;
  errorRate: number;
  toolFailures: number;
  p50: number | null;
  p95: number | null;
  p99: number | null;
  maxLatencyMs: number | null;
}

export interface TargetStats {
  targetId: string;
  windowMinutes: number;
  overall: CallStats & { sessions: number };
  byTool: (CallStats & { rpcMethod: string | null; toolName: string | null })[];
  note: string;
}

export interface SessionSummary {
  sessionId: string;
  calls: number;
  errors: number;
  toolFailures: number;
  startedAt: string | null;
  lastSeen: string | null;
  durationMs: number;
  tools: string[];
  methods: string[];
}

export interface JsonChange {
  path: string;
  kind: 'changed' | 'added' | 'removed';
  before?: unknown;
  after?: unknown;
}

export interface ReplayOutcome {
  traceId: string;
  targetId: string;
  replayedUrl: string;
  identical: boolean;
  original: { status: string; httpStatus: number | null; latencyMs: number; recordedAt: string };
  replay: { status: string; httpStatus: number | null; latencyMs: number; errorDetail: string | null; body: unknown };
  diff: { identical: boolean; changes: JsonChange[]; changeCount: number; capped: boolean };
  recordedTraceId: string | null;
}

/**
 * One place that talks to the API, so an error surfaces as the message the
 * API sent rather than as "Failed to load traces" — a 409 from a replay
 * explains exactly what to do about it, and throwing that away in favour of
 * a generic string was losing the useful half.
 */
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, { cache: 'no-store', ...init });

  if (!res.ok) {
    throw new Error(await messageFrom(res));
  }

  return res.status === 204 ? (undefined as T) : (res.json() as Promise<T>);
}

async function messageFrom(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (body && typeof body.message === 'string') return body.message;
    if (Array.isArray(body?.message)) return body.message.join(', ');
  } catch {
    // not JSON — fall through to the status line
  }
  return `${res.status} ${res.statusText}`;
}

function asJson(body: unknown): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

export function fetchTargets(): Promise<Target[]> {
  return request<Target[]>('/targets');
}

export function createTarget(input: { name: string; targetUrl: string }): Promise<Target> {
  return request<Target>('/targets', asJson(input));
}

export function removeTarget(id: string): Promise<void> {
  return request<void>(`/targets/${id}`, { method: 'DELETE' });
}

export function fetchTraces(targetId: string, filters: TraceFilters = {}): Promise<Trace[]> {
  return request<Trace[]>(`/traces?${traceQuery(targetId, filters)}`);
}

export function fetchTrace(id: string): Promise<Trace> {
  return request<Trace>(`/traces/${id}`);
}

export function setTracePinned(id: string, pinned: boolean): Promise<Trace> {
  return request<Trace>(`/traces/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pinned }),
  });
}

export function fetchIncidents(targetId: string): Promise<Incident[]> {
  return request<Incident[]>(`/traces/fingerprints?targetId=${encodeURIComponent(targetId)}`);
}

export function fetchStats(targetId: string, windowMinutes: number): Promise<TargetStats> {
  return request<TargetStats>(`/targets/${targetId}/stats?windowMinutes=${windowMinutes}`);
}

export function fetchSessions(targetId: string): Promise<SessionSummary[]> {
  return request<SessionSummary[]>(`/targets/${targetId}/sessions`);
}

export function replayTrace(
  id: string,
  options: { allowRedacted?: boolean; record?: boolean; ignorePaths?: string[] } = {},
): Promise<ReplayOutcome> {
  return request<ReplayOutcome>(`/traces/${id}/replay`, asJson(options));
}

export function traceQuery(targetId: string, filters: TraceFilters): string {
  const params = new URLSearchParams({ targetId });

  if (filters.status) params.set('status', filters.status);
  if (filters.method) params.set('method', filters.method);
  if (filters.tool) params.set('tool', filters.tool);
  if (filters.sessionId) params.set('sessionId', filters.sessionId);
  if (filters.toolFailed) params.set('toolFailed', 'true');
  if (filters.limit) params.set('limit', String(filters.limit));

  return params.toString();
}

/**
 * Whether a trace arriving live belongs in the list currently on screen.
 *
 * The feed pushes every trace for every target, so with a filter applied the
 * list would otherwise fill with rows that contradict it — the filter would
 * appear to stop working the moment traffic arrived. Mirrors the API's own
 * filtering, including the glob on tool names.
 */
export function matchesFilters(trace: Trace, targetId: string | null, filters: TraceFilters): boolean {
  if (trace.targetId !== targetId) return false;
  if (filters.status && trace.status !== filters.status) return false;
  if (filters.method && trace.rpcMethod !== filters.method) return false;
  if (filters.sessionId && trace.sessionId !== filters.sessionId) return false;
  if (filters.toolFailed && !trace.toolFailed) return false;
  if (filters.tool && !matchesGlob(trace.toolName, filters.tool)) return false;
  return true;
}

function matchesGlob(value: string | null, pattern: string): boolean {
  if (!pattern.includes('*')) return value === pattern;

  const expression = new RegExp(`^${pattern.split('*').map(escapeRegex).join('.*')}$`, 'i');
  return value !== null && expression.test(value);
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function proxyUrlFor(targetId: string): string {
  return `${API_URL}/t/${targetId}`;
}
