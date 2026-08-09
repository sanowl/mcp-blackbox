import 'reflect-metadata';
import { DataSource, DataSourceOptions } from 'typeorm';
import { Target } from '../targets/target.entity';
import { Trace } from '../traces/trace.entity';

/**
 * One description of how to reach the database, shared by the running app and
 * by the TypeORM CLI.
 *
 * The CLI needs a DataSource it can import without booting Nest, and the app
 * needs the same connection details — keeping them in two places is how a
 * migration ends up being generated against a schema nobody runs.
 */
export function buildDataSourceOptions(env: NodeJS.ProcessEnv = process.env): DataSourceOptions {
  return {
    type: 'postgres',
    url: env.DATABASE_URL,
    entities: [Target, Trace],
    migrations: [__dirname + '/migrations/*.{ts,js}'],
    migrationsTableName: 'blackbox_migrations',
    // Off unless a deployment asks for it. It was on, with a comment saying
    // to swap it for migrations before production, and in the meantime every
    // column added to an entity silently altered the table — including on a
    // database holding traces someone wanted to keep.
    synchronize: readSynchronize(env.DB_SYNCHRONIZE),
    // Migrations run at boot by default, which is what makes the first
    // deployment after this change uneventful: the initial migration is
    // written to match the schema synchronize was already producing.
    migrationsRun: env.DB_MIGRATIONS_RUN !== 'false',
  };
}

export function readSynchronize(value: string | undefined): boolean {
  const normalized = (value ?? '').trim().toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'on';
}

/** The export the TypeORM CLI looks for. */
export default new DataSource(buildDataSourceOptions());
