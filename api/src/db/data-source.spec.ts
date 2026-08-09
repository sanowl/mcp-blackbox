import { buildDataSourceOptions, readSynchronize } from './data-source';

describe('readSynchronize', () => {
  it('is off when unset, which is the point of the change', () => {
    expect(readSynchronize(undefined)).toBe(false);
    expect(readSynchronize('')).toBe(false);
  });

  it('reads the affirmative spellings', () => {
    for (const value of ['true', 'TRUE', '1', 'yes', 'on', ' true ']) {
      expect(readSynchronize(value)).toBe(true);
    }
  });

  it('does not read a negative spelling as truthy just because it is a non-empty string', () => {
    // The failure this guards against would silently re-enable schema
    // rewriting on a database holding traces someone wanted to keep.
    for (const value of ['false', 'FALSE', '0', 'no', 'off']) {
      expect(readSynchronize(value)).toBe(false);
    }
  });
});

describe('buildDataSourceOptions', () => {
  const options = (env: Record<string, string | undefined> = {}) =>
    buildDataSourceOptions({ DATABASE_URL: 'postgres://u:p@localhost:5432/db', ...env } as NodeJS.ProcessEnv) as any;

  it('never synchronizes unless asked', () => {
    expect(options().synchronize).toBe(false);
    expect(options({ DB_SYNCHRONIZE: 'true' }).synchronize).toBe(true);
  });

  it('runs migrations at boot by default', () => {
    expect(options().migrationsRun).toBe(true);
    expect(options({ DB_MIGRATIONS_RUN: 'false' }).migrationsRun).toBe(false);
  });

  it('keeps its migration bookkeeping out of the way of the default table name', () => {
    expect(options().migrationsTableName).toBe('blackbox_migrations');
  });

  it('carries the connection string through', () => {
    expect(options({ DATABASE_URL: 'postgres://x:y@db:5432/blackbox' }).url).toBe('postgres://x:y@db:5432/blackbox');
  });

  it('registers both entities, so a migration is generated against the whole schema', () => {
    expect(options().entities).toHaveLength(2);
  });
});
