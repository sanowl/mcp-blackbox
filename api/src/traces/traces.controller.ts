import { Controller, Get, Param, Query } from '@nestjs/common';
import { TracesService } from './traces.service';
import { TraceFilters } from './trace-query';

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
}
