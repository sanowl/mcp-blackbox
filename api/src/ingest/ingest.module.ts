import { Module } from '@nestjs/common';
import { TargetsModule } from '../targets/targets.module';
import { TracesModule } from '../traces/traces.module';
import { IngestController } from './ingest.controller';

@Module({
  imports: [TargetsModule, TracesModule],
  controllers: [IngestController],
})
export class IngestModule {}
