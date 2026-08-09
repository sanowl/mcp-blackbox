import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Trace } from './trace.entity';
import { EventsGateway } from '../events/events.gateway';
import { RedactionConfig, readRedactionConfig, redactBody } from '../redaction/redact';
import { decodeRequest, decodeResponse } from '../rpc/decode-rpc';
import { capCapturedBody, readMaxCapturedBytes } from './capture-limits';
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
  private readonly maxCapturedBytes: number;

  constructor(
    @InjectRepository(Trace) private readonly repo: Repository<Trace>,
    private readonly events: EventsGateway,
    private readonly config: ConfigService,
  ) {
    this.redaction = readRedactionConfig({
      keys: this.config.get<string>('REDACT_KEYS'),
      paths: this.config.get<string>('REDACT_PATHS'),
    });
    this.maxCapturedBytes = readMaxCapturedBytes(this.config.get<string>('MAX_CAPTURED_BYTES'));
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
   *
   * Capping happens after redaction, and for the same reason it happens
   * here: the decoded columns and the live feed must see the same trace
   * that Postgres does. Decoding still reads the full payload, so a
   * truncated body does not cost you the method or the tool name.
   */
  async record(input: RecordTraceInput) {
    const request = decodeRequest(input.requestBody);
    const response = decodeResponse(input.responseBody);

    const requestBody = capCapturedBody(redactBody(input.requestBody, this.redaction), this.maxCapturedBytes);
    const responseBody = capCapturedBody(redactBody(input.responseBody, this.redaction), this.maxCapturedBytes);

    const trace = await this.repo.save(
      this.repo.create({
        ...input,
        requestBody: requestBody.value,
        responseBody: responseBody.value,
        truncated: requestBody.truncated || responseBody.truncated,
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

  /**
   * Mirrors TargetsService: a missing row is a 404, not the 500 that
   * TypeORM's own findOneOrFail turns into once its EntityNotFoundError
   * reaches Nest unmapped.
   */
  async findOneOrFail(id: string) {
    const trace = await this.repo.findOne({ where: { id } });
    if (!trace) throw new NotFoundException('Trace not found');
    return trace;
  }

  /**
   * Pinning is the only thing standing between a trace and the retention
   * sweep. Errors pin themselves when they are recorded; this is how a
   * successful call worth keeping gets the same protection, and how an
   * error that turned out to be noise gives it up.
   */
  async setPinned(id: string, pinned: boolean) {
    const trace = await this.findOneOrFail(id);
    if (trace.pinned === pinned) return trace;

    trace.pinned = pinned;
    return this.repo.save(trace);
  }
}
