import { Module } from '@nestjs/common';
import { ProxyController } from './proxy.controller';
import { TargetsModule } from '../targets/targets.module';
import { TracesModule } from '../traces/traces.module';

@Module({
  imports: [TargetsModule, TracesModule],
  controllers: [ProxyController],
})
export class ProxyModule {}
