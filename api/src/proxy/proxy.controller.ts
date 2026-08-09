import { Controller, Delete, Get, HttpException, HttpStatus, Param, Post, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { URL } from 'url';
import { TargetsService } from '../targets/targets.service';
import { TracesService } from '../traces/traces.service';
import { readForwardHeaders } from '../config/forward-headers';
import { buildForwardHeaders, forwardRequest } from './forward-request';
import { parseResponseBody } from './parse-response-body';
import { classifyTrace } from './classify-trace';
import { pickRelayedHeaders } from './pick-relayed-headers';
import { asCapturedBuffer, decodeCapturedBody } from './raw-body';
import { InvalidSubPathError, resolveTargetUrl } from './resolve-target-url';
import { SseFrameReader, StoredFrame, capFrames, toStoredFrame } from './sse-frames';
import { assertSafeToDial, readAllowPrivateTargets } from './ssrf-guard';

// A target is a path prefix, not a single endpoint: the older HTTP+SSE
// transport splits its stream and its messages across two paths, and
// Streamable HTTP servers mount siblings next to the endpoint you
// register. Both route shapes are declared so /t/:targetId keeps working
// exactly as it did.
const PROXY_PATHS = [':targetId', ':targetId/*'];

@Controller('t')
export class ProxyController {
  private readonly extraHeaders: string[];
  private readonly allowPrivate: boolean;

  constructor(
    private readonly targets: TargetsService,
    private readonly traces: TracesService,
    private readonly config: ConfigService,
  ) {
    this.extraHeaders = readForwardHeaders(this.config.get<string>('FORWARD_HEADERS'));
    this.allowPrivate = readAllowPrivateTargets(this.config.get<string>('ALLOW_PRIVATE_TARGETS'));
  }

  @Post(PROXY_PATHS)
  post(@Param('targetId') targetId: string, @Req() req: Request, @Res() res: Response) {
    return this.relay(targetId, 'POST', req, res);
  }

  @Get(PROXY_PATHS)
  get(@Param('targetId') targetId: string, @Req() req: Request, @Res() res: Response) {
    return this.relay(targetId, 'GET', req, res);
  }

  @Delete(PROXY_PATHS)
  del(@Param('targetId') targetId: string, @Req() req: Request, @Res() res: Response) {
    return this.relay(targetId, 'DELETE', req, res);
  }

  private async relay(targetId: string, method: 'GET' | 'POST' | 'DELETE', req: Request, res: Response) {
    const target = await this.targets.findOneOrFail(targetId);
    const timeoutMs = Number(this.config.get('PROXY_TIMEOUT_MS') ?? 10000);
    const maxFrames = Number(this.config.get('MAX_FRAMES_PER_TRACE') ?? 500);

    let dialUrl: string;
    try {
      dialUrl = resolveTargetUrl(target.targetUrl, subPathOf(req), queryOf(req));
    } catch (err: any) {
      if (err instanceof InvalidSubPathError) throw new HttpException(err.message, HttpStatus.BAD_REQUEST);
      throw err;
    }

    // Dial-time SSRF guard: resolve the hostname at the moment of every
    // request, not just at registration. A hostname that pointed somewhere
    // safe when the target was registered can resolve to an internal address
    // later (DNS rebinding), so we re-check here.
    try {
      const { hostname } = new URL(dialUrl);
      await assertSafeToDial(hostname, { allowPrivate: this.allowPrivate });
    } catch (err: any) {
      throw new HttpException(err.message ?? 'Blocked target address', HttpStatus.FORBIDDEN);
    }

    // The bytes as they arrived, forwarded unchanged, with a parsed copy
    // kept only for the trace. See raw-body.ts for why the two are not the
    // same thing.
    const rawBody = asCapturedBuffer(req.body);
    const requestBody = decodeCapturedBody(rawBody);
    const requestPath = subPathOf(req) ?? null;

    const headers = buildForwardHeaders(req.headers as Record<string, string | string[] | undefined>, {
      extraHeaders: this.extraHeaders,
    });
    const requestSessionId = typeof req.headers['mcp-session-id'] === 'string' ? req.headers['mcp-session-id'] : null;

    const startedAt = Date.now();
    const result = await forwardRequest(dialUrl, method, headers, rawBody, timeoutMs);

    if (result.requestError || !result.bodyStream) {
      const errorDetail = result.requestError ?? 'No response body';
      await this.traces.record({
        targetId: target.id,
        requestBody,
        responseBody: null,
        status: 'error',
        httpStatus: result.httpStatus,
        latencyMs: result.latencyMs,
        errorDetail,
        sessionId: requestSessionId,
        requestPath,
        requestMethod: method,
      });
      res.status(result.httpStatus ?? 502).json({ jsonrpc: '2.0', error: { code: -32000, message: errorDetail } });
      return;
    }

    res.status(result.httpStatus ?? 200);
    const relayedHeaders = pickRelayedHeaders(result.responseHeaders);
    for (const [name, value] of Object.entries(relayedHeaders)) {
      res.setHeader(name, value);
    }

    const contentType = result.responseHeaders['content-type'] ?? '';
    const isStream = contentType.includes('text/event-stream');
    const frameReader = new SseFrameReader(() => Date.now() - startedAt);
    const frames: StoredFrame[] = [];

    // Tee the stream: relay each chunk to the caller live, and keep a
    // copy to parse and store once the exchange is finished. A trace
    // isn't recorded until the stream ends, so a connection that's
    // deliberately kept open (a long-lived GET) won't show up until it
    // closes — the honest limitation of a v1 recorder. If the target
    // dies mid-stream, reader.read() throws — caught below so the
    // failure still gets a trace instead of vanishing silently, which
    // would defeat the entire point of a recorder.
    const chunks: Buffer[] = [];
    const reader = result.bodyStream.getReader();
    let streamError: string | null = null;
    let ttfbMs: number | null = null;
    try {
      // eslint-disable-next-line no-constant-condition
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = Buffer.from(value);
        if (ttfbMs === null) ttfbMs = Date.now() - startedAt;
        chunks.push(chunk);
        if (isStream) frames.push(...frameReader.push(chunk).map(toStoredFrame));
        res.write(chunk);
      }
    } catch (err: any) {
      streamError = err?.message ?? 'Stream interrupted';
    } finally {
      res.end();
    }

    // Whatever the stream ended mid-frame on is still evidence, and a
    // stream that died has no terminating blank line by definition.
    if (isStream) frames.push(...frameReader.flush().map(toStoredFrame));

    const rawText = Buffer.concat(chunks).toString('utf-8');
    const responseBody = parseResponseBody(rawText, contentType);
    const { status, errorDetail } = streamError
      ? { status: 'error' as const, errorDetail: streamError }
      : classifyTrace({ httpStatus: result.httpStatus, responseBody, requestError: null });

    await this.traces.record({
      targetId: target.id,
      requestBody,
      responseBody,
      status,
      httpStatus: result.httpStatus,
      latencyMs: result.latencyMs,
      errorDetail,
      // The session id can be minted by the target on initialize, so the
      // response header wins over whatever the caller sent.
      sessionId: result.responseHeaders['mcp-session-id'] ?? requestSessionId,
      requestPath,
      requestMethod: method,
      frames: isStream ? capFrames(frames, maxFrames) : null,
      frameCount: frames.length,
      ttfbMs,
    });
  }
}

/**
 * Express fills params['0'] with whatever matched the wildcard, already
 * percent-decoded. Undefined on the bare /t/:targetId route.
 */
function subPathOf(req: Request): string | undefined {
  const rest = (req.params as Record<string, string | undefined>)['0'];
  return typeof rest === 'string' ? rest : undefined;
}

function queryOf(req: Request): string {
  const mark = req.originalUrl.indexOf('?');
  return mark === -1 ? '' : req.originalUrl.slice(mark);
}
