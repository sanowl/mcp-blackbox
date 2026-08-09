import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { PRUNE_AGED_PINS_SQL, PRUNE_TRACES_SQL } from './prune-query';
import { countDeleted } from './deleted-rows';

export interface SweepResult {
  pruned: number;
  unpinnedByAge: number;
}

@Injectable()
export class RetentionService {
  private readonly logger = new Logger(RetentionService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Prunes non-pinned traces down to `keepPerTarget` per target, choosing
   * which to keep by coverage rather than by recency. See prune-query.ts
   * for the policy and select-survivors.ts for the reference
   * implementation the query is tested against.
   *
   * Then, only if PINNED_MAX_AGE_DAYS is set, removes pinned traces past
   * that age. Pinned means "kept forever" by default and that stays true
   * unless a deployment asks for otherwise.
   */
  async sweep(): Promise<SweepResult> {
    const keepPerTarget = Number(this.config.get('TRACES_KEPT_PER_TARGET') ?? 200);
    const pruned = countDeleted(await this.dataSource.query(PRUNE_TRACES_SQL, [keepPerTarget]));
    if (pruned > 0) {
      this.logger.log(`Pruned ${pruned} non-pinned trace(s)`);
    }

    const unpinnedByAge = await this.prunePinsPastMaxAge();

    return { pruned, unpinnedByAge };
  }

  private async prunePinsPastMaxAge(): Promise<number> {
    const maxAgeDays = Number(this.config.get('PINNED_MAX_AGE_DAYS') ?? 0);
    if (!Number.isFinite(maxAgeDays) || maxAgeDays <= 0) return 0;

    const deleted = countDeleted(await this.dataSource.query(PRUNE_AGED_PINS_SQL, [maxAgeDays]));
    if (deleted > 0) {
      this.logger.log(`Deleted ${deleted} pinned trace(s) older than ${maxAgeDays} day(s)`);
    }
    return deleted;
  }
}
