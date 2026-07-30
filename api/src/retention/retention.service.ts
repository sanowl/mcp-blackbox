import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { Trace } from '../traces/trace.entity';
import { Target } from '../targets/target.entity';
import { selectTracesToPrune } from './select-traces-to-prune';

@Injectable()
export class RetentionService {
  private readonly logger = new Logger(RetentionService.name);

  constructor(
    @InjectRepository(Trace) private readonly tracesRepo: Repository<Trace>,
    @InjectRepository(Target) private readonly targetsRepo: Repository<Target>,
    private readonly config: ConfigService,
  ) {}

  async sweep() {
    const keepPerTarget = Number(this.config.get('TRACES_KEPT_PER_TARGET') ?? 200);
    const targets = await this.targetsRepo.find();

    let totalPruned = 0;
    for (const target of targets) {
      const traces = await this.tracesRepo.find({
        where: { targetId: target.id },
        select: ['id', 'pinned', 'timestamp'],
      });

      const idsToPrune = selectTracesToPrune(traces, keepPerTarget);
      if (idsToPrune.length > 0) {
        await this.tracesRepo.delete(idsToPrune);
        totalPruned += idsToPrune.length;
      }
    }

    if (totalPruned > 0) {
      this.logger.log(`Pruned ${totalPruned} non-pinned trace(s) across ${targets.length} target(s)`);
    }
    return totalPruned;
  }
}
