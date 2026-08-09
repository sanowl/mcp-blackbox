import { IsIn, IsInt, IsObject, IsOptional, IsString, Max, Min } from 'class-validator';

/**
 * A trace recorded by something other than the proxy.
 *
 * The proxy makes the call itself, so it knows the status, the latency and the
 * bodies first-hand. A wrapper around a stdio server does too, but it is a
 * separate process — so this is the shape it reports, and everything that
 * cannot be reported honestly over stdio is simply absent rather than faked:
 * there is no HTTP status, no path and no session header on a pipe.
 */
export class IngestTraceDto {
  /** Undefined is allowed: a notification has no response, and a request that never got one is the interesting case. */
  @IsOptional()
  requestBody?: unknown;

  @IsOptional()
  responseBody?: unknown;

  @IsIn(['ok', 'error'])
  status: 'ok' | 'error';

  @IsInt()
  @Min(0)
  // A day. Past that the caller has a clock problem, not a slow tool.
  @Max(86_400_000)
  latencyMs: number;

  @IsOptional()
  @IsString()
  errorDetail?: string | null;

  @IsOptional()
  @IsString()
  sessionId?: string | null;

  @IsOptional()
  @IsObject()
  meta?: Record<string, unknown>;
}
