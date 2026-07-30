import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Trace } from './trace.entity';
import { EventsGateway } from '../events/events.gateway';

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
  constructor(
    @InjectRepository(Trace) private readonly repo: Repository<Trace>,
    private readonly events: EventsGateway,
  ) {}

  async record(input: RecordTraceInput) {
    const trace = await this.repo.save(
      this.repo.create({ ...input, pinned: input.status === 'error' }),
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
