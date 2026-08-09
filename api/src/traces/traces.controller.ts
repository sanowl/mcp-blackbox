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

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.traces.findOneOrFail(id);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateTraceDto) {
    return this.traces.setPinned(id, dto.pinned);
  }
}
