import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { TargetsService } from './targets.service';
import { CreateTargetDto } from './dto/create-target.dto';

@Controller('targets')
export class TargetsController {
  constructor(private readonly targets: TargetsService) {}

  @Get()
  findAll() {
    return this.targets.findAll();
  }

  @Post()
  create(@Body() dto: CreateTargetDto) {
    return this.targets.create(dto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.targets.remove(id);
  }
}
