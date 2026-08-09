import { ConflictException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { URL } from 'url';
import { TargetsService } from '../targets/targets.service';
import { TracesService } from '../traces/traces.service';
import { buildForwardHeaders, forwardRequest } from '../proxy/forward-request';
import { resolveTargetUrl } from '../proxy/resolve-target-url';
import { parseResponseBody } from '../proxy/parse-response-body';
import { classifyTrace } from '../proxy/classify-trace';
import { assertSafeToDial, readAllowPrivateTargets } from '../proxy/ssrf-guard';
import { PLACEHOLDER } from '../redaction/redact';
import { JsonDiff, diffJson } from './diff-json';

export interface ReplayOptions {
  /** Send the stored body even though redaction has already changed it. */
  allowRedacted?: boolean;
  /** Record the replay as a trace of its own, so it shows up in the feed. */
  record?: boolean;
  /** Paths whose differences are noise for this call — generated ids, timestamps. */
  ignorePaths?: string[];
  /** Headers to send with the replay, for the credential the stored trace does not have. */
  headers?: Record<string, string>;
}

export interface ReplayOutcome {
  traceId: string;
  targetId: string;
  /** The endpoint that was actually dialed, which is not always the target's base. */
  replayedUrl: string;
  identical: boolean;
  original: { status: string; httpStatus: number | null; latencyMs: number; recordedAt: Date };
  replay: { status: string; httpStatus: number | null; latencyMs: number; errorDetail: string | null; body: unknown };
  diff: JsonDiff;
  recordedTraceId: string | null;
}

/**
 * Sends a recorded request at its target again and says what changed.
 *
 * This is the point of having kept the request. A trace answers "what
 * happened"; a replay answers "does it still happen", which is the question
 * you have when a server was upgraded, or when a failure was intermittent
 * and you need to know whether it is fixed. It also turns the trace store
 * into a regression corpus: real captured traffic, replayable.
 *
 * It really does call the target. That is the entire point and it is also a
 * side effect on someone else's system, so it happens only when explicitly
 * asked for, one trace at a time, and never as part of recording.
 *
 * The endpoint replayed is the one the call was made against, not the
 * target's base path — a target is a path prefix, and replaying
 * /messages against / would ask a different question and get a
 * confident, meaningless answer.
 *
 * One honest limitation: a replay is faithful only up to what was stored.
 * The proxy forwards the bytes it received, but what it *keeps* is the
 * decoded body, so replaying re-serialises it — a 64-bit id or a 1.0 in the
 * original request does not survive the round trip. For a target that cares
 * about exact bytes, a replay is a close approximation rather than the same
 * request. The query string is not stored either, so a call that carried
 * one is replayed without it.
 */
@Injectable()
export class ReplayService {
  constructor(
    private readonly traces: TracesService,
    private readonly targets: TargetsService,
    private readonly config: ConfigService,
  ) {}

  async replay(traceId: string, options: ReplayOptions = {}): Promise<ReplayOutcome> {
    const trace = await this.traces.findOneOrFail(traceId);
    const target = await this.targets.findOneOrFail(trace.targetId);

    // Checked before the body, because a GET never had one: reading the
    // absent body first would answer with the vaguer message and leave this
    // one unreachable.
    const method = replayableMethod(trace.requestMethod);
    if (!method) {
      throw new ConflictException(`A recorded ${trace.requestMethod} carried no body, so there is nothing to replay`);
    }

    if (trace.requestBody === null || trace.requestBody === undefined) {
      throw new ConflictException('This trace has no request body to replay');
    }

    // A stored body has been through redaction, so a credential in it is
    // the placeholder now. Sending that means replaying a request the
    // client never made and getting a 401 that says nothing about the
    // target. Better to refuse and say why than to produce a confident
    // wrong answer.
    if (!options.allowRedacted && containsPlaceholder(trace.requestBody)) {
      throw new ConflictException(
        'The stored request was redacted, so replaying it would send [redacted] where a value used to be. ' +
          'Pass allowRedacted to send it anyway, or supply the value in headers.',
      );
    }

    const timeoutMs = Number(this.config.get('PROXY_TIMEOUT_MS') ?? 10000);
    const dialUrl = resolveTargetUrl(target.targetUrl, trace.requestPath ?? undefined);
    const { hostname } = new URL(dialUrl);
    await assertSafeToDial(hostname, {
      allowPrivate: readAllowPrivateTargets(this.config.get<string>('ALLOW_PRIVATE_TARGETS')),
    });

    const headers = {
      ...buildForwardHeaders({}),
      ...(trace.sessionId ? { 'mcp-session-id': trace.sessionId } : {}),
      ...lowercaseKeys(options.headers ?? {}),
    };

    const result = await forwardRequest(dialUrl, method, headers, serialize(trace.requestBody), timeoutMs);
    const body = result.bodyStream
      ? parseResponseBody(await drain(result.bodyStream), result.responseHeaders['content-type'] ?? '')
      : null;

    const { status, errorDetail } = classifyTrace({
      httpStatus: result.httpStatus,
      responseBody: body,
      requestError: result.requestError,
    });

    const diff = diffJson(trace.responseBody, body, { ignorePaths: options.ignorePaths });

    const recorded = options.record
      ? await this.traces.record({
          targetId: target.id,
          requestBody: trace.requestBody,
          responseBody: body,
          status,
          httpStatus: result.httpStatus,
          latencyMs: result.latencyMs,
          errorDetail,
          sessionId: trace.sessionId,
          requestPath: trace.requestPath,
          requestMethod: trace.requestMethod,
        })
      : null;

    return {
      traceId: trace.id,
      targetId: target.id,
      replayedUrl: dialUrl,
      identical: diff.identical,
      original: {
        status: trace.status,
        httpStatus: trace.httpStatus,
        latencyMs: trace.latencyMs,
        recordedAt: trace.timestamp,
      },
      replay: { status, httpStatus: result.httpStatus, latencyMs: result.latencyMs, errorDetail, body },
      diff,
      recordedTraceId: recorded?.id ?? null,
    };
  }
}

/**
 * Walks the stored body looking for the redaction placeholder. Depth is
 * bounded the same way the redactor bounds it, so a pathological payload
 * cannot turn this into the expensive part of a replay.
 */
export function containsPlaceholder(value: unknown, depth = 0): boolean {
  if (depth > 24) return false;
  if (value === PLACEHOLDER) return true;

  if (Array.isArray(value)) {
    return value.some((item) => containsPlaceholder(item, depth + 1));
  }

  if (typeof value === 'object' && value !== null) {
    return Object.values(value).some((item) => containsPlaceholder(item, depth + 1));
  }

  return false;
}

/**
 * The stored body is the decoded one, so a replay has to serialise it
 * again. See the limitation noted on the class.
 */
function serialize(body: unknown): Buffer {
  return Buffer.from(JSON.stringify(body), 'utf-8');
}

/**
 * A recorded GET or DELETE carried no body, so replaying it as one would be
 * a different request. Only the method that had something to send is
 * replayable, and the refusal says which one it was.
 */
function replayableMethod(recorded: string | undefined): 'POST' | null {
  return (recorded ?? 'POST').toUpperCase() === 'POST' ? 'POST' : null;
}

function lowercaseKeys(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
}

async function drain(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const chunks: Buffer[] = [];

  // eslint-disable-next-line no-constant-condition
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(Buffer.from(value));
  }

  return Buffer.concat(chunks).toString('utf-8');
}
