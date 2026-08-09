import { Module } from '@nestjs/common';
import { TargetsModule } from '../targets/targets.module';
import { InsightsController } from './insights.controller';
import { InsightsService } from './insights.service';

@Module({
  imports: [TargetsModule],
  controllers: [InsightsController],
  providers: [InsightsService],
})
export class InsightsModule {}
