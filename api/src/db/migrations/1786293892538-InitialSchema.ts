import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The schema, as one migration, replacing synchronize.
 *
 * Shaped to be safe on two different databases, because both exist. A fresh
 * one has nothing and needs the tables. An existing one was built by
 * synchronize — at whatever entity version happened to be checked out when it
 * last booted — so it may have the tables with some of the columns. A plain
 * CREATE TABLE fails on the second, and CREATE TABLE IF NOT EXISTS alone
 * would leave it missing whichever columns arrived later. Doing both converges
 * either starting point on the same schema.
 *
 * The ADD COLUMNs cover the columns added after the first version, every one
 * of which carries a default or is nullable — so they are safe to add to a
 * table that already holds traces. The three NOT NULL columns without
 * defaults (targetId, status, latencyMs) have existed since the first commit
 * and cannot be missing.
 */
export class InitialSchema1786293892538 implements MigrationInterface {
  name = 'InitialSchema1786293892538';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // synchronize created this for us; a migration has to ask.
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "targets" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "name" character varying NOT NULL,
        "targetUrl" character varying NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_87084f49e9de9dd6a3e83906584" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "traces" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "targetId" character varying NOT NULL,
        "requestBody" jsonb,
        "responseBody" jsonb,
        "status" character varying NOT NULL,
        "httpStatus" integer,
        "latencyMs" integer NOT NULL,
        "errorDetail" text,
        "pinned" boolean NOT NULL DEFAULT false,
        "rpcMethod" character varying,
        "rpcId" character varying,
        "toolName" character varying,
        "errorCode" integer,
        "toolFailed" boolean NOT NULL DEFAULT false,
        "isNotification" boolean NOT NULL DEFAULT false,
        "batchSize" integer NOT NULL DEFAULT '0',
        "sessionId" character varying,
        "requestPath" character varying,
        "requestMethod" character varying NOT NULL DEFAULT 'POST',
        "frames" jsonb,
        "frameCount" integer NOT NULL DEFAULT '0',
        "ttfbMs" integer,
        "fingerprintHash" character varying,
        "truncated" boolean NOT NULL DEFAULT false,
        "timestamp" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_a28bd8d9b09a77802bb18fbc2f5" PRIMARY KEY ("id")
      )
    `);

    for (const column of LATER_COLUMNS) {
      await queryRunner.query(`ALTER TABLE "traces" ADD COLUMN IF NOT EXISTS ${column}`);
    }

    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_a6924fe6cb11dd21ef4079db7f" ON "traces" ("targetId", "timestamp")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_c27a57711330f228132245e955" ON "traces" ("targetId", "rpcMethod", "timestamp")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_2c00257be3ce2e74f6acd42882" ON "traces" ("targetId", "toolName", "timestamp")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_22e9dd947c2eca71315a11a8a2" ON "traces" ("targetId", "sessionId", "timestamp")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_52ee5358b3046d278f879d845a" ON "traces" ("targetId", "fingerprintHash")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "public"."IDX_52ee5358b3046d278f879d845a"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "public"."IDX_22e9dd947c2eca71315a11a8a2"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "public"."IDX_2c00257be3ce2e74f6acd42882"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "public"."IDX_c27a57711330f228132245e955"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "public"."IDX_a6924fe6cb11dd21ef4079db7f"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "traces"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "targets"`);
  }
}

/**
 * Columns added to traces after the first version, in the order they arrived.
 * A database built by synchronize at any point in that history is missing
 * some suffix of this list.
 */
const LATER_COLUMNS = [
  `"pinned" boolean NOT NULL DEFAULT false`,
  `"rpcMethod" character varying`,
  `"rpcId" character varying`,
  `"toolName" character varying`,
  `"errorCode" integer`,
  `"toolFailed" boolean NOT NULL DEFAULT false`,
  `"isNotification" boolean NOT NULL DEFAULT false`,
  `"batchSize" integer NOT NULL DEFAULT '0'`,
  `"sessionId" character varying`,
  `"requestPath" character varying`,
  `"requestMethod" character varying NOT NULL DEFAULT 'POST'`,
  `"frames" jsonb`,
  `"frameCount" integer NOT NULL DEFAULT '0'`,
  `"ttfbMs" integer`,
  `"fingerprintHash" character varying`,
  `"truncated" boolean NOT NULL DEFAULT false`,
];
