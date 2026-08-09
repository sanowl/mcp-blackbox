import { RetentionService } from './retention.service';

/**
 * The mock answers in the shape the postgres driver actually answers in —
 * [rows, affectedCount] for a DELETE ... RETURNING — because the previous
 * mock returned a bare rows array, which is what a SELECT returns. The
 * service read .length off the result, that read 2 for any delete at all,
 * and the test agreed with it. prune-query.pg.spec.ts is what caught it;
 * this keeps it caught without needing a database.
 */
function serviceWith(env: Record<string, unknown>, results: unknown[] = [[[], 0]]) {
  const calls: { sql: string; params: unknown[] }[] = [];
  let call = 0;

  const config = { get: (key: string) => env[key] } as any;
  const dataSource = {
    query: (sql: string, params: unknown[]) => {
      calls.push({ sql, params });
      return Promise.resolve(results[Math.min(call++, results.length - 1)]);
    },
  } as any;

  return { service: new RetentionService(config, dataSource), calls };
}

const deleting = (...ids: string[]) => [ids.map((id) => ({ id })), ids.length];

function normalise(sql: string): string {
  return sql.replace(/\s+/g, ' ').trim();
}

describe('RetentionService.sweep', () => {
  it('prunes in a single query rather than one per target', async () => {
    const { service, calls } = serviceWith({ TRACES_KEPT_PER_TARGET: 200 });

    await service.sweep();

    expect(calls).toHaveLength(1);
  });

  it('passes the configured keep count as a parameter', async () => {
    const { service, calls } = serviceWith({ TRACES_KEPT_PER_TARGET: 50 });

    await service.sweep();

    expect(calls[0].params).toEqual([50]);
  });

  it('falls back to 200 when nothing is configured', async () => {
    const { service, calls } = serviceWith({});

    await service.sweep();

    expect(calls[0].params).toEqual([200]);
  });

  it('only ever considers non-pinned traces', async () => {
    const { service, calls } = serviceWith({});

    await service.sweep();

    expect(normalise(calls[0].sql)).toContain('WHERE pinned = false');
  });

  it('spends the budget on coverage: depth across shapes before recency', async () => {
    const { service, calls } = serviceWith({});

    await service.sweep();
    const sql = normalise(calls[0].sql);

    // the inner window ranks depth within a shape...
    expect(sql).toContain('PARTITION BY "targetId", "rpcMethod", "toolName", status, "toolFailed"');
    // ...and the outer one spends the budget depth-first, recency second
    expect(sql).toContain('PARTITION BY "targetId" ORDER BY depth ASC, timestamp DESC, id DESC');
  });

  it('breaks timestamp ties on id so the same rows survive every sweep', async () => {
    const { service, calls } = serviceWith({});

    await service.sweep();

    expect(normalise(calls[0].sql)).toContain('ORDER BY timestamp DESC, id DESC');
  });

  it('only puts targets that are over budget through the windows', async () => {
    const { service, calls } = serviceWith({});

    await service.sweep();

    expect(normalise(calls[0].sql)).toContain('HAVING COUNT(*) > $1');
  });

  it('reports how many rows it deleted', async () => {
    const { service } = serviceWith({}, [deleting('a', 'b', 'c')]);

    expect(await service.sweep()).toEqual({ pruned: 3, unpinnedByAge: 0 });
  });

  it('reports zero when there was nothing to prune', async () => {
    const { service } = serviceWith({}, [[[], 0]]);

    expect(await service.sweep()).toEqual({ pruned: 0, unpinnedByAge: 0 });
  });

  it('still reports correctly if the driver ever returns a plain rows array', async () => {
    const { service } = serviceWith({}, [[{ id: 'a' }, { id: 'b' }]]);

    expect((await service.sweep()).pruned).toBe(2);
  });

  describe('pinned traces past a maximum age', () => {
    it('are left alone by default, because pinned means kept forever', async () => {
      const { service, calls } = serviceWith({});

      const result = await service.sweep();

      expect(calls).toHaveLength(1);
      expect(result.unpinnedByAge).toBe(0);
    });

    it('are deleted when a maximum age is configured', async () => {
      const { service, calls } = serviceWith({ PINNED_MAX_AGE_DAYS: 30 }, [deleting('a'), deleting('x', 'y')]);

      const result = await service.sweep();

      expect(calls).toHaveLength(2);
      expect(calls[1].params).toEqual([30]);
      expect(normalise(calls[1].sql)).toContain('WHERE pinned = true');
      expect(result).toEqual({ pruned: 1, unpinnedByAge: 2 });
    });

    it('ignores a zero, a negative or an unparseable age', async () => {
      for (const value of [0, -1, 'soon', '']) {
        const { service, calls } = serviceWith({ PINNED_MAX_AGE_DAYS: value });
        await service.sweep();
        expect(calls).toHaveLength(1);
      }
    });
  });
});
