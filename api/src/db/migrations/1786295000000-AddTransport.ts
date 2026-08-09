import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Which transport a trace arrived over.
 *
 * Defaulted to 'http' so every trace already in the store keeps meaning what
 * it meant: all of them came through the proxy, because until now that was the
 * only way in.
 */
export class AddTransport1786295000000 implements MigrationInterface {
  name = 'AddTransport1786295000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "traces" ADD COLUMN IF NOT EXISTS "transport" character varying NOT NULL DEFAULT 'http'`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "traces" DROP COLUMN IF EXISTS "transport"`);
  }
}
