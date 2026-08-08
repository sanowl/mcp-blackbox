const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3011';
const API_KEY = process.env.NEXT_PUBLIC_API_KEY ?? '';

function headers(extra: Record<string, string> = {}): Record<string, string> {
  return API_KEY ? { ...extra, authorization: `Bearer ${API_KEY}` } : extra;
}

export interface Target {
  id: string;
  name: string;
  targetUrl: string;
  createdAt: string;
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
  timestamp: string;
}

export async function fetchTargets(): Promise<Target[]> {
  const res = await fetch(`${API_URL}/targets`, { cache: 'no-store', headers: headers() });
  if (!res.ok) throw new Error('Failed to load targets');
  return res.json();
}

export async function createTarget(input: { name: string; targetUrl: string }): Promise<Target> {
  const res = await fetch(`${API_URL}/targets`, {
    method: 'POST',
    headers: headers({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error('Failed to add target');
  return res.json();
}

export async function removeTarget(id: string): Promise<void> {
  const res = await fetch(`${API_URL}/targets/${id}`, { method: 'DELETE', headers: headers() });
  if (!res.ok) throw new Error('Failed to remove target');
}

export async function fetchTraces(targetId: string): Promise<Trace[]> {
  const res = await fetch(`${API_URL}/traces?targetId=${targetId}`, { cache: 'no-store', headers: headers() });
  if (!res.ok) throw new Error('Failed to load traces');
  return res.json();
}

export function proxyUrlFor(targetId: string): string {
  return `${API_URL}/t/${targetId}`;
}
