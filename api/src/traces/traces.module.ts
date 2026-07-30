import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Trace } from './trace.entity';
import { TracesService } from './traces.service';
import { TracesController } from './traces.controller';
import { EventsModule } from '../events/events.module';

@Module({
  imports: [TypeOrmModule.forFeature([Trace]), EventsModule],
  providers: [TracesService],
  controllers: [TracesController],
  exports: [TracesService],
})
export class TracesModule {}
