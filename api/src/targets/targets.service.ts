import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Target } from './target.entity';
import { CreateTargetDto } from './dto/create-target.dto';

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

  async remove(id: string) {
    await this.findOneOrFail(id);
    await this.repo.delete(id);
  }
}
