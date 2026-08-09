import { Body, Controller, Param, Post } from '@nestjs/common';
import { ReplayService } from './replay.service';
import { ReplayDto } from './dto/replay.dto';

@Controller('traces')
export class ReplayController {
  constructor(private readonly replay: ReplayService) {}

  /**
   * POST rather than GET: this calls the real target, which is a side
   * effect on someone else's system and must not be something a link
   * preview or a crawler can trigger.
   */
  @Post(':id/replay')
  run(@Param('id') id: string, @Body() dto: ReplayDto) {
    return this.replay.replay(id, dto ?? {});
  }
}
