import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { TargetsService } from '../targets/targets.service';
import { TracesService } from '../traces/traces.service';
import { IngestTraceDto } from './dto/ingest-trace.dto';

/**
 * Where a recorder that is not the proxy files its traces.
 *
 * The proxy records what it forwards, which covers exactly one MCP transport.
 * A stdio server is launched by the client as a subprocess and speaks over a
 * pipe — there is nothing to point at a proxy URL, and until now nothing to
 * record it with either. The wrapper in stdio/ observes that pipe and posts
 * here, so a stdio exchange lands in the same store, with the same decoding,
 * redaction, fingerprinting and retention as everything else.
 *
 * Guarded by the API key like the rest of the management API, because this
 * writes to the trace store. That is a deliberate difference from /t/: the
 * proxy is addressed by an unguessable target id and carries the caller's own
 * credentials, while this is a plain write endpoint.
 */
@Controller('targets')
export class IngestController {
  constructor(
    private readonly targets: TargetsService,
    private readonly traces: TracesService,
  ) {}

  @Post(':targetId/traces')
  @HttpCode(201)
  async record(@Param('targetId') targetId: string, @Body() dto: IngestTraceDto) {
    const target = await this.targets.findOneOrFail(targetId);

    const trace = await this.traces.record({
      targetId: target.id,
      requestBody: dto.requestBody ?? null,
      responseBody: dto.responseBody ?? null,
      status: dto.status,
      // Deliberately null rather than 200: there was no HTTP exchange, and a
      // status invented here would be read as one that happened.
      httpStatus: null,
      latencyMs: dto.latencyMs,
      errorDetail: dto.errorDetail ?? null,
      sessionId: dto.sessionId ?? null,
      requestPath: null,
      requestMethod: 'STDIO',
      transport: 'stdio',
    });

    return { id: trace.id, status: trace.status, pinned: trace.pinned };
  }
}
