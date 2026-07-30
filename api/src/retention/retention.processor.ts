import { Processor, WorkerHost } from '@nestjs/bullmq';
import { RetentionService } from './retention.service';
import { RETENTION_QUEUE } from './retention.scheduler';

@Processor(RETENTION_QUEUE)
export class RetentionProcessor extends WorkerHost {
  constructor(private readonly retention: RetentionService) {
    super();
  }

  async process() {
    await this.retention.sweep();
  }
}
