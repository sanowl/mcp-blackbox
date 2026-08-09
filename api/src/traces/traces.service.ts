import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Trace } from './trace.entity';
import { EventsGateway } from '../events/events.gateway';
import { RedactionConfig, readRedactionConfig, redactBody } from '../redaction/redact';

export interface RecordTraceInput {
  targetId: string;
  requestBody: unknown;
  responseBody: unknown;
  status: 'ok' | 'error';
  httpStatus: number | null;
  latencyMs: number;
  errorDetail: string | null;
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
   * Redacts here rather than at the call sites, because this is the one
   * place a trace becomes durable — and the same object is what gets
   * broadcast to the live feed, so a secret stripped here is stripped in
   * both directions.
   */
  async record(input: RecordTraceInput) {
    const trace = await this.repo.save(
      this.repo.create({
        ...input,
        requestBody: redactBody(input.requestBody, this.redaction),
        responseBody: redactBody(input.responseBody, this.redaction),
        pinned: input.status === 'error',
      }),
    );
    this.events.broadcastTrace(trace);
    return trace;
  }

  findForTarget(targetId: string, limit = 100) {
    return this.repo.find({ where: { targetId }, order: { timestamp: 'DESC' }, take: limit });
  }

  findOneOrFail(id: string) {
    return this.repo.findOneOrFail({ where: { id } });
  }
}
