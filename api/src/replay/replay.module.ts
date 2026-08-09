import { Module } from '@nestjs/common';
import { TargetsModule } from '../targets/targets.module';
import { TracesModule } from '../traces/traces.module';
import { ReplayController } from './replay.controller';
import { ReplayService } from './replay.service';

@Module({
  imports: [TargetsModule, TracesModule],
  controllers: [ReplayController],
  providers: [ReplayService],
})
export class ReplayModule {}
