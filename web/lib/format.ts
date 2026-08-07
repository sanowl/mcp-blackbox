export function formatMs(ms: number | null): string {
  if (ms === null) return '—';
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString();
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString();
}

export function formatDuration(startIso: string, endIso: string): string {
  return formatMs(new Date(endIso).getTime() - new Date(startIso).getTime());
}

export function formatJson(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return value;
  return JSON.stringify(value, null, 2);
}

export function callLabel(trace: { rpcMethod: string | null; toolName: string | null; httpMethod: string }): string {
  if (trace.toolName) return `tools/call · ${trace.toolName}`;
  if (trace.rpcMethod) return trace.rpcMethod;
  return trace.httpMethod;
}
