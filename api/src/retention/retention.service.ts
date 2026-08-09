import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { PRUNE_TRACES_SQL } from './prune-query';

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
   */
  async sweep() {
    const keepPerTarget = Number(this.config.get('TRACES_KEPT_PER_TARGET') ?? 200);

    const result = await this.dataSource.query<{ id: string }[]>(PRUNE_TRACES_SQL, [keepPerTarget]);

    const totalPruned = result.length;
    if (totalPruned > 0) {
      this.logger.log(`Pruned ${totalPruned} non-pinned trace(s)`);
    }
    return totalPruned;
  }
}
