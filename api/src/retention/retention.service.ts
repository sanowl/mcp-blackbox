import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { Trace } from '../traces/trace.entity';
import { Target } from '../targets/target.entity';

@Injectable()
export class RetentionService {
  private readonly logger = new Logger(RetentionService.name);

  constructor(
    @InjectRepository(Trace) private readonly tracesRepo: Repository<Trace>,
    @InjectRepository(Target) private readonly targetsRepo: Repository<Target>,
    private readonly config: ConfigService,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Prunes non-pinned traces beyond the newest `keepPerTarget` per target
   * using a single DELETE … WHERE id IN (SELECT … window function) query.
   * Nothing crosses the wire to Node except a row count — no full-table
   * scan into memory, no JS sort.
   */
  async sweep() {
    const keepPerTarget = Number(this.config.get('TRACES_KEPT_PER_TARGET') ?? 200);

    const result = await this.dataSource.query<{ count: string }[]>(
      `
      DELETE FROM traces
      WHERE id IN (
        SELECT id FROM (
          SELECT id,
                 ROW_NUMBER() OVER (
                   PARTITION BY "targetId"
                   ORDER BY timestamp DESC
                 ) AS rn
          FROM traces
          WHERE pinned = false
        ) ranked
        WHERE rn > $1
      )
      RETURNING id
      `,
      [keepPerTarget],
    );

    const totalPruned = result.length;
    if (totalPruned > 0) {
      this.logger.log(`Pruned ${totalPruned} non-pinned trace(s)`);
    }
    return totalPruned;
  }
}
