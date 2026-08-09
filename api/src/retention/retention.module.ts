import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { RetentionService } from './retention.service';
import { RetentionScheduler, RETENTION_QUEUE } from './retention.scheduler';
import { RetentionProcessor } from './retention.processor';

@Module({
  imports: [BullModule.registerQueue({ name: RETENTION_QUEUE })],
  providers: [RetentionService, RetentionScheduler, RetentionProcessor],
})
export class RetentionModule {}

