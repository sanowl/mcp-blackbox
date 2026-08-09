import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Trace } from './trace.entity';
import { EventsGateway } from '../events/events.gateway';
import { RedactionConfig, readRedactionConfig, redactBody } from '../redaction/redact';
import { decodeRequest, decodeResponse } from '../rpc/decode-rpc';
import { DEFAULT_TRACE_LIMIT, TraceFilters, buildTraceWhere, readLimit } from './trace-query';

export interface RecordTraceInput {
  targetId: string;
  requestBody: unknown;
  responseBody: unknown;
  status: 'ok' | 'error';
  httpStatus: number | null;
  latencyMs: number;
  errorDetail: string | null;
  sessionId?: string | null;
}

@Injectable()
export class TracesService {
  private readonly redaction: RedactionConfig;

  constructor(
    @InjectRepository(Trace) private readonly repo: Repository<Trace>,
    private readonly events: EventsGateway,
    private readonly config: ConfigService,
  ) {
    this.redaction = readRedactionConfig({
      keys: this.config.get<string>('REDACT_KEYS'),
      paths: this.config.get<string>('REDACT_PATHS'),
    });
  }

  /**
   * Decodes and redacts here rather than at the call sites, because this
   * is the one place a trace becomes durable — and the same object is
   * handed to the live feed, so a secret stripped here is stripped in
   * both directions.
   *
   * Decoding reads the original payload, not the redacted one: a
   * credential is never a method name or a tool name, and reading the
   * redacted copy would mean placeholders leaking into indexed columns.
   */
  async record(input: RecordTraceInput) {
    const request = decodeRequest(input.requestBody);
    const response = decodeResponse(input.responseBody);

    const trace = await this.repo.save(
      this.repo.create({
        ...input,
        requestBody: redactBody(input.requestBody, this.redaction),
        responseBody: redactBody(input.responseBody, this.redaction),
        pinned: input.status === 'error',
        rpcMethod: request.method,
        rpcId: request.id,
        toolName: request.toolName,
        isNotification: request.isNotification,
        batchSize: request.batchSize,
        errorCode: response.errorCode,
        toolFailed: response.toolFailed,
        sessionId: input.sessionId ?? null,
      }),
    );
    this.events.broadcastTrace(trace);
    return trace;
  }

  findForTarget(targetId: string, limit = DEFAULT_TRACE_LIMIT) {
    return this.repo.find({ where: { targetId }, order: { timestamp: 'DESC' }, take: limit });
  }

  search(filters: TraceFilters) {
    return this.repo.find({
      where: buildTraceWhere(filters),
      order: { timestamp: 'DESC' },
      take: readLimit(filters.limit),
    });
  }

  findOneOrFail(id: string) {
    return this.repo.findOneOrFail({ where: { id } });
  }
}
