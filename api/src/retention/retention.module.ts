import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Trace } from '../traces/trace.entity';
import { Target } from '../targets/target.entity';
import { RetentionService } from './retention.service';
import { RetentionScheduler, RETENTION_QUEUE } from './retention.scheduler';
import { RetentionProcessor } from './retention.processor';

@Module({
  imports: [
    TypeOrmModule.forFeature([Trace, Target]),
    BullModule.registerQueue({ name: RETENTION_QUEUE }),
  ],
  providers: [RetentionService, RetentionScheduler, RetentionProcessor],
})
export class RetentionModule {}

