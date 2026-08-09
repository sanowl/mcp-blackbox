import { Controller, Delete, Get, HttpException, HttpStatus, Param, Post, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { URL } from 'url';
import { TargetsService } from '../targets/targets.service';
import { TracesService } from '../traces/traces.service';
import { buildForwardHeaders, forwardRequest } from './forward-request';
import { parseResponseBody } from './parse-response-body';
import { classifyTrace } from './classify-trace';
import { pickRelayedHeaders } from './pick-relayed-headers';
import { assertSafeToDial } from './ssrf-guard';

@Controller('t')
export class ProxyController {
  constructor(
    private readonly targets: TargetsService,
    private readonly traces: TracesService,
    private readonly config: ConfigService,
  ) {}

  @Post(':targetId')
  post(@Param('targetId') targetId: string, @Req() req: Request, @Res() res: Response) {
    return this.relay(targetId, 'POST', req, res, req.body);
  }

  @Get(':targetId')
  get(@Param('targetId') targetId: string, @Req() req: Request, @Res() res: Response) {
    return this.relay(targetId, 'GET', req, res, null);
  }

  @Delete(':targetId')
  del(@Param('targetId') targetId: string, @Req() req: Request, @Res() res: Response) {
    return this.relay(targetId, 'DELETE', req, res, null);
  }

  private async relay(targetId: string, method: 'GET' | 'POST' | 'DELETE', req: Request, res: Response, body: unknown) {
    const target = await this.targets.findOneOrFail(targetId);
    const timeoutMs = Number(this.config.get('PROXY_TIMEOUT_MS') ?? 10000);

    // Dial-time SSRF guard: resolve the hostname at the moment of every
    // request, not just at registration. A hostname that pointed somewhere
    // safe when the target was registered can resolve to an internal address
    // later (DNS rebinding), so we re-check here.
    try {
      const { hostname } = new URL(target.targetUrl);
      await assertSafeToDial(hostname);
    } catch (err: any) {
      throw new HttpException(err.message ?? 'Blocked target address', HttpStatus.FORBIDDEN);
    }

    const headers = buildForwardHeaders(req.headers as Record<string, string | string[] | undefined>);
    const requestSessionId = typeof req.headers['mcp-session-id'] === 'string' ? req.headers['mcp-session-id'] : null;

    const result = await forwardRequest(target.targetUrl, method, headers, body, timeoutMs);

    if (result.requestError || !result.bodyStream) {
      const errorDetail = result.requestError ?? 'No response body';
      await this.traces.record({
        targetId: target.id,
        requestBody: body,
        responseBody: null,
        status: 'error',
        httpStatus: result.httpStatus,
        latencyMs: result.latencyMs,
        errorDetail,
        sessionId: requestSessionId,
      });
      res.status(result.httpStatus ?? 502).json({ jsonrpc: '2.0', error: { code: -32000, message: errorDetail } });
      return;
    }

    res.status(result.httpStatus ?? 200);
    const relayedHeaders = pickRelayedHeaders(result.responseHeaders);
    for (const [name, value] of Object.entries(relayedHeaders)) {
      res.setHeader(name, value);
    }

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
    try {
      // eslint-disable-next-line no-constant-condition
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = Buffer.from(value);
        chunks.push(chunk);
        res.write(chunk);
      }
    } catch (err: any) {
      streamError = err?.message ?? 'Stream interrupted';
    } finally {
      res.end();
    }

    const rawText = Buffer.concat(chunks).toString('utf-8');
    const responseBody = parseResponseBody(rawText, result.responseHeaders['content-type'] ?? '');
    const { status, errorDetail } = streamError
      ? { status: 'error' as const, errorDetail: streamError }
      : classifyTrace({ httpStatus: result.httpStatus, responseBody, requestError: null });

    await this.traces.record({
      targetId: target.id,
      requestBody: body,
      responseBody,
      status,
      httpStatus: result.httpStatus,
      latencyMs: result.latencyMs,
      errorDetail,
      // The session id can be minted by the target on initialize, so the
      // response header wins over whatever the caller sent.
      sessionId: result.responseHeaders['mcp-session-id'] ?? requestSessionId,
    });
  }
}
