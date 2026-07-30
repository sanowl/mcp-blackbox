import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('targets')
export class Target {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  name: string;

  @Column()
  targetUrl: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
