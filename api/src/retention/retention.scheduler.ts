import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { ConfigService } from '@nestjs/config';

export const RETENTION_QUEUE = 'retention-sweep';

@Injectable()
export class RetentionScheduler implements OnModuleInit {
  constructor(
    @InjectQueue(RETENTION_QUEUE) private readonly queue: Queue,
    private readonly config: ConfigService,
  ) {}

  async onModuleInit() {
    const intervalMs = Number(this.config.get('RETENTION_SWEEP_INTERVAL_MS') ?? 300000);
    await this.queue.add(
      'sweep',
      {},
      {
        jobId: 'sweep',
        repeat: { every: intervalMs },
        removeOnComplete: true,
        removeOnFail: 20,
      },
    );
  }
}
