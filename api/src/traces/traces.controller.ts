import { Body, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import { TracesService } from './traces.service';
import { TraceFilters } from './trace-query';
import { UpdateTraceDto } from './dto/update-trace.dto';

@Controller('traces')
export class TracesController {
  constructor(private readonly traces: TracesService) {}

  @Get()
  search(@Query() filters: TraceFilters) {
    return this.traces.search(filters);
  }

  @Get('fingerprints')
  fingerprints(@Query('targetId') targetId: string, @Query('limit') limit?: string) {
    return this.traces.groupFailures(targetId, limit ? Number(limit) : undefined);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.traces.findOneOrFail(id);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateTraceDto) {
    return this.traces.setPinned(id, dto.pinned);
  }
}
