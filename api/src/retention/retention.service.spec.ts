import { RetentionService } from './retention.service';

function serviceWith(keepPerTarget: unknown, rows: { id: string }[]) {
  const calls: { sql: string; params: unknown[] }[] = [];

  const config = { get: () => keepPerTarget } as any;
  const dataSource = {
    query: (sql: string, params: unknown[]) => {
      calls.push({ sql, params });
      return Promise.resolve(rows);
    },
  } as any;

  return { service: new RetentionService(config, dataSource), calls };
}

function normalise(sql: string): string {
  return sql.replace(/\s+/g, ' ').trim();
}

describe('RetentionService.sweep', () => {
  it('prunes in a single query rather than one per target', async () => {
    const { service, calls } = serviceWith(200, []);

    await service.sweep();

    expect(calls).toHaveLength(1);
  });

  it('passes the configured keep count as a parameter', async () => {
    const { service, calls } = serviceWith(50, []);

    await service.sweep();

    expect(calls[0].params).toEqual([50]);
  });

  it('falls back to 200 when nothing is configured', async () => {
    const { service, calls } = serviceWith(undefined, []);

    await service.sweep();

    expect(calls[0].params).toEqual([200]);
  });

  it('only ever considers non-pinned traces', async () => {
    const { service, calls } = serviceWith(200, []);

    await service.sweep();

    expect(normalise(calls[0].sql)).toContain('WHERE pinned = false');
  });

  it('ranks within a target, newest first', async () => {
    const { service, calls } = serviceWith(200, []);

    await service.sweep();

    expect(normalise(calls[0].sql)).toContain('PARTITION BY "targetId"');
    expect(normalise(calls[0].sql)).toContain('ORDER BY timestamp DESC');
  });

  it('breaks timestamp ties on id so the same rows survive every sweep', async () => {
    const { service, calls } = serviceWith(200, []);

    await service.sweep();

    expect(normalise(calls[0].sql)).toContain('ORDER BY timestamp DESC, id DESC');
  });

  it('reports how many rows it deleted', async () => {
    const { service } = serviceWith(200, [{ id: 'a' }, { id: 'b' }, { id: 'c' }]);

    expect(await service.sweep()).toBe(3);
  });

  it('reports zero when there was nothing to prune', async () => {
    const { service } = serviceWith(200, []);

    expect(await service.sweep()).toBe(0);
  });
});
