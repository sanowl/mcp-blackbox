import { Controller, Get, Param, Query } from '@nestjs/common';
import { TargetsService } from '../targets/targets.service';
import { InsightsService } from './insights.service';
import { readWindowMinutes } from './stats-query';
import { readSessionLimit } from './sessions-query';

/**
 * Mounted under /targets because both answers are about a target rather
 * than about one trace. Declaring them as :targetId/... keeps them out of
 * the way of TargetsService's own /targets/:id — a different number of
 * segments, so neither can shadow the other.
 */
@Controller('targets')
export class InsightsController {
  constructor(
    private readonly targets: TargetsService,
    private readonly insights: InsightsService,
  ) {}

  @Get(':targetId/stats')
  async stats(@Param('targetId') targetId: string, @Query('windowMinutes') windowMinutes?: string) {
    // 404 for a target that does not exist, rather than zeroes that read
    // as "this target is quiet".
    await this.targets.findOneOrFail(targetId);
    return this.insights.statsFor(targetId, readWindowMinutes(windowMinutes));
  }

  @Get(':targetId/sessions')
  async sessions(@Param('targetId') targetId: string, @Query('limit') limit?: string) {
    await this.targets.findOneOrFail(targetId);
    return this.insights.sessionsFor(targetId, readSessionLimit(limit));
  }
}
