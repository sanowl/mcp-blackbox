import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

export type TraceStatus = 'ok' | 'error';

@Entity('traces')
export class Trace {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  targetId: string;

  @Column({ type: 'jsonb', nullable: true })
  requestBody: unknown;

  @Column({ type: 'jsonb', nullable: true })
  responseBody: unknown;

  @Column({ type: 'varchar' })
  status: TraceStatus;

  @Column({ nullable: true, type: 'int' })
  httpStatus: number | null;

  @Column({ type: 'int' })
  latencyMs: number;

  @Column({ nullable: true, type: 'text' })
  errorDetail: string | null;

  // Pinned traces are never auto-pruned by the retention sweep. Every
  // error trace is pinned the moment it's recorded.
  @Column({ default: false })
  pinned: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  timestamp: Date;
}
