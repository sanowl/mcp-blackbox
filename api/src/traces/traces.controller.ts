import { Controller, Get, Param, Query } from '@nestjs/common';
import { TracesService } from './traces.service';

@Controller('traces')
export class TracesController {
  constructor(private readonly traces: TracesService) {}

  @Get()
  findForTarget(@Query('targetId') targetId: string, @Query('limit') limit?: string) {
    return this.traces.findForTarget(targetId, limit ? Number(limit) : undefined);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.traces.findOneOrFail(id);
  }
}
