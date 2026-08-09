import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Target } from './target.entity';
import { Trace } from '../traces/trace.entity';
import { CreateTargetDto } from './dto/create-target.dto';

export interface RemovedTarget {
  id: string;
  deletedTraces: number;
}

@Injectable()
export class TargetsService {
  constructor(
    @InjectRepository(Target)
    private readonly repo: Repository<Target>,
  ) {}

  findAll() {
    return this.repo.find({ order: { createdAt: 'ASC' } });
  }

  async findOneOrFail(id: string) {
    const target = await this.repo.findOne({ where: { id } });
    if (!target) throw new NotFoundException('Target not found');
    return target;
  }

  create(dto: CreateTargetDto) {
    return this.repo.save(this.repo.create(dto));
  }

  /**
   * Removes a target and everything recorded against it.
   *
   * Deleting the target used to leave its traces behind. Nothing referenced
   * them any more — the dashboard lists traces per target and the target was
   * gone — so they were invisible, and permanent: the retention sweep trims
   * per targetId, which for an id that no longer exists means trimming to a
   * budget nobody will ever look at, and pinned ones are never trimmed at all.
   * A store that only grows is bad; a store that only grows with rows nobody
   * can see is worse.
   *
   * Both deletes are one transaction, so a failure halfway cannot produce the
   * exact state this is fixing.
   */
  async remove(id: string): Promise<RemovedTarget> {
    await this.findOneOrFail(id);

    return this.repo.manager.transaction(async (manager) => {
      const traces = await manager.delete(Trace, { targetId: id });
      await manager.delete(Target, id);

      return { id, deletedTraces: traces.affected ?? 0 };
    });
  }
}
