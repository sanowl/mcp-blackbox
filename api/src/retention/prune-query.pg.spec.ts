import { DataSource, QueryRunner } from 'typeorm';
import { PRUNE_AGED_PINS_SQL, PRUNE_TRACES_SQL } from './prune-query';
import { RetainableTrace, selectSurvivors } from './select-survivors';
import { deletedRows } from './deleted-rows';

/**
 * The retention policy has two implementations: select-survivors.ts, which
 * is readable and thoroughly tested, and prune-query.ts, which is the one
 * that actually runs. Nothing connected them — the SQL was asserted by
 * matching substrings of itself, which cannot catch a window clause that
 * ranks the wrong way round.
 *
 * This runs both against generated data and requires them to agree, so the
 * reference implementation earns its keep as an oracle instead of being a
 * second thing to maintain.
 *
 * Needs a Postgres. CI provides one; locally, TEST_DATABASE_URL or
 * DATABASE_URL. Everything happens in its own schema and is dropped
 * afterwards, so it never touches a real traces table.
 *
 * It goes through TypeORM's query path on a single pinned connection: the
 * same interface RetentionService uses, and the only way a `SET
 * search_path` survives more than one statement through a pool.
 */

const connectionString = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const SCHEMA = 'retention_differential';

/** A deterministic PRNG, so a disagreement can be reproduced from its seed. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

interface Fixture extends RetainableTrace {
  targetId: string;
  pinned: boolean;
}

/**
 * Ids are fixed-width and ASCII alphanumeric on purpose: both
 * implementations break a timestamp tie on id, and only a fixed-width
 * ASCII id is guaranteed to order the same way under a Postgres collation
 * and a JavaScript string comparison.
 */
function idFor(index: number): string {
  return `t${String(index).padStart(10, '0')}`;
}

function generate(seed: number, count: number, targets: number): Fixture[] {
  const next = random(seed);
  const methods = ['tools/call', 'tools/list', 'resources/read', null];
  const tools = ['search', 'write', 'checkout', null];
  const startedAt = Date.UTC(2026, 0, 1);

  return Array.from({ length: count }, (_, index) => {
    // Timestamps land on a coarse grid so ties happen often, which is the
    // case a naive ORDER BY gets wrong.
    const minute = Math.floor(next() * Math.max(1, Math.floor(count / 3)));

    return {
      id: idFor(index),
      targetId: `target-${Math.floor(next() * targets)}`,
      timestamp: new Date(startedAt + minute * 60_000),
      rpcMethod: methods[Math.floor(next() * methods.length)],
      toolName: tools[Math.floor(next() * tools.length)],
      status: next() < 0.2 ? 'error' : 'ok',
      toolFailed: next() < 0.15,
      pinned: next() < 0.1,
    };
  });
}

/** What the reference implementation says should be deleted, per target. */
function expectedDeletions(fixtures: Fixture[], keepPerTarget: number): Set<string> {
  const byTarget = new Map<string, Fixture[]>();
  for (const fixture of fixtures) {
    if (fixture.pinned) continue; // pinned traces are never candidates
    const existing = byTarget.get(fixture.targetId);
    if (existing) existing.push(fixture);
    else byTarget.set(fixture.targetId, [fixture]);
  }

  const deleted = new Set<string>();
  for (const candidates of byTarget.values()) {
    const survivors = selectSurvivors(candidates, keepPerTarget);
    for (const candidate of candidates) {
      if (!survivors.has(candidate.id)) deleted.add(candidate.id);
    }
  }
  return deleted;
}

if (!connectionString) {
  describe('the prune query against Postgres', () => {
    // Skipping locally is a convenience; skipping in CI would mean the two
    // implementations of the policy stopped being checked against each
    // other and nothing said so. CI sets REQUIRE_PG_TESTS.
    if (process.env.REQUIRE_PG_TESTS === '1') {
      it('must run, and cannot: no TEST_DATABASE_URL or DATABASE_URL is set', () => {
        throw new Error('REQUIRE_PG_TESTS=1 but no Postgres connection string was provided');
      });
    } else {
      it.skip('skipped: set TEST_DATABASE_URL or DATABASE_URL to run the differential test', () => undefined);
    }
  });
} else {
  describe('the prune query against Postgres', () => {
    let dataSource: DataSource;
    let db: QueryRunner;

    beforeAll(async () => {
      dataSource = new DataSource({ type: 'postgres', url: connectionString, entities: [] });
      await dataSource.initialize();
      db = dataSource.createQueryRunner();
      await db.connect();

      await db.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
      await db.query(`CREATE SCHEMA ${SCHEMA}`);
      // Unqualified `traces` in the production query resolves here, so the
      // statement under test is the statement that ships, character for
      // character.
      await db.query(`SET search_path TO ${SCHEMA}`);
      await db.query(`
        CREATE TABLE traces (
          id text PRIMARY KEY,
          "targetId" text NOT NULL,
          timestamp timestamptz NOT NULL,
          "rpcMethod" text,
          "toolName" text,
          status text NOT NULL,
          "toolFailed" boolean NOT NULL DEFAULT false,
          pinned boolean NOT NULL DEFAULT false
        )
      `);
    }, 30000);

    afterAll(async () => {
      if (!dataSource?.isInitialized) return;
      await db.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
      await db.release();
      await dataSource.destroy();
    });

    async function load(fixtures: Fixture[]) {
      await db.query('TRUNCATE traces');
      if (fixtures.length === 0) return;

      const values: unknown[] = [];
      const rows = fixtures.map((fixture, index) => {
        const offset = index * 8;
        values.push(
          fixture.id,
          fixture.targetId,
          fixture.timestamp.toISOString(),
          fixture.rpcMethod,
          fixture.toolName,
          fixture.status,
          fixture.toolFailed,
          fixture.pinned,
        );
        return `($${offset + 1},$${offset + 2},$${offset + 3},$${offset + 4},$${offset + 5},$${offset + 6},$${offset + 7},$${offset + 8})`;
      });

      await db.query(
        `INSERT INTO traces (id, "targetId", timestamp, "rpcMethod", "toolName", status, "toolFailed", pinned)
         VALUES ${rows.join(',')}`,
        values,
      );
    }

    async function prune(keepPerTarget: number): Promise<Set<string>> {
      // Unwrapped the same way production unwraps it, so this covers the
      // reading as well as the statement.
      const rows = deletedRows(await db.query(PRUNE_TRACES_SQL, [keepPerTarget]));
      return new Set(rows.map((row) => row.id));
    }

    async function remaining(): Promise<Set<string>> {
      const rows: { id: string }[] = await db.query('SELECT id FROM traces');
      return new Set(rows.map((row) => row.id));
    }

    describe.each([
      { seed: 1, count: 400, targets: 3, keep: 20 },
      { seed: 2, count: 400, targets: 3, keep: 5 },
      { seed: 3, count: 250, targets: 1, keep: 7 },
      { seed: 4, count: 600, targets: 8, keep: 13 },
      { seed: 5, count: 60, targets: 4, keep: 200 },
      { seed: 6, count: 120, targets: 2, keep: 1 },
    ])('on generated data (seed $seed, keep $keep)', ({ seed, count, targets, keep }) => {
      it('deletes exactly what the reference implementation would', async () => {
        const fixtures = generate(seed, count, targets);
        await load(fixtures);

        const deleted = await prune(keep);
        const expected = expectedDeletions(fixtures, keep);

        expect([...deleted].sort()).toEqual([...expected].sort());
      }, 30000);

      it('leaves every pinned trace in place', async () => {
        const fixtures = generate(seed, count, targets);
        await load(fixtures);
        await prune(keep);

        const left = await remaining();
        for (const fixture of fixtures.filter((f) => f.pinned)) {
          expect(left.has(fixture.id)).toBe(true);
        }
      }, 30000);

      it('leaves no target holding more non-pinned traces than its budget', async () => {
        await load(generate(seed, count, targets));
        await prune(keep);

        const counts: { count: string }[] = await db.query(
          'SELECT COUNT(*) AS count FROM traces WHERE pinned = false GROUP BY "targetId"',
        );
        for (const row of counts) {
          expect(Number(row.count)).toBeLessThanOrEqual(keep);
        }
      }, 30000);
    });

    it('is a no-op when every target is inside its budget', async () => {
      await load(generate(11, 40, 4));
      expect((await prune(500)).size).toBe(0);
    });

    it('is a no-op on an empty table', async () => {
      await load([]);
      expect((await prune(10)).size).toBe(0);
    });

    it('keeps the newest when a target has only one shape', async () => {
      const at = (minutes: number) => new Date(Date.UTC(2026, 0, 1) + minutes * 60_000);
      await load(
        [5, 4, 3, 2, 1].map((minute, index) => ({
          id: idFor(index),
          targetId: 'target-solo',
          timestamp: at(minute),
          rpcMethod: 'tools/call',
          toolName: 'search',
          status: 'ok',
          toolFailed: false,
          pinned: false,
        })),
      );

      await prune(2);

      // ids 0 and 1 hold minutes 5 and 4, the two newest
      expect([...(await remaining())].sort()).toEqual([idFor(0), idFor(1)]);
    });

    it('saves a rare shape that pure recency would have deleted', async () => {
      const routine = Array.from({ length: 50 }, (_, index) => ({
        id: idFor(index),
        targetId: 'target-mixed',
        timestamp: new Date(Date.UTC(2026, 0, 2) + index * 60_000),
        rpcMethod: 'tools/call',
        toolName: 'health',
        status: 'ok',
        toolFailed: false,
        pinned: false,
      }));
      const rare = {
        id: idFor(999),
        targetId: 'target-mixed',
        // by far the oldest, so recency alone deletes it first
        timestamp: new Date(Date.UTC(2026, 0, 1)),
        rpcMethod: 'tools/call',
        toolName: 'checkout',
        status: 'error',
        toolFailed: true,
        pinned: false,
      };

      await load([...routine, rare]);
      await prune(5);

      expect((await remaining()).has(rare.id)).toBe(true);
    });

    it('breaks a timestamp tie the same way twice, so a sweep is stable', async () => {
      const tied = Array.from({ length: 10 }, (_, index) => ({
        id: idFor(index),
        targetId: 'target-tied',
        timestamp: new Date(Date.UTC(2026, 0, 1)),
        rpcMethod: 'tools/call',
        toolName: 'search',
        status: 'ok',
        toolFailed: false,
        pinned: false,
      }));

      await load(tied);
      await prune(4);
      const first = [...(await remaining())].sort();

      await load(tied);
      await prune(4);
      expect([...(await remaining())].sort()).toEqual(first);
    });

    describe('the aged-pin sweep', () => {
      it('deletes pinned traces past the age and nothing else', async () => {
        const old = new Date(Date.now() - 40 * 24 * 3600 * 1000);
        const recent = new Date(Date.now() - 2 * 24 * 3600 * 1000);
        const row = (id: string, timestamp: Date, pinned: boolean) => ({
          id,
          targetId: 'target-aged',
          timestamp,
          rpcMethod: 'tools/call',
          toolName: 'search',
          status: 'error',
          toolFailed: false,
          pinned,
        });

        await load([
          row(idFor(1), old, true),
          row(idFor(2), recent, true),
          row(idFor(3), old, false),
        ]);

        const deleted = deletedRows(await db.query(PRUNE_AGED_PINS_SQL, [30]));

        expect(deleted.map((row) => row.id)).toEqual([idFor(1)]);
        expect([...(await remaining())].sort()).toEqual([idFor(2), idFor(3)]);
      });
    });

    describe('what the driver returns', () => {
      it('answers a DELETE ... RETURNING with [rows, affectedCount], which a bare length reads as 2', async () => {
        await load([
          {
            id: idFor(1),
            targetId: 'target-shape',
            timestamp: new Date(Date.UTC(2026, 0, 1)),
            rpcMethod: 'tools/call',
            toolName: 'search',
            status: 'ok',
            toolFailed: false,
            pinned: false,
          },
        ]);

        const raw = await db.query('DELETE FROM traces WHERE pinned = false RETURNING id');

        // This is the premise deleted-rows.ts is built on. If a TypeORM
        // upgrade changes it, this fails here rather than silently making
        // every sweep report the wrong number again.
        expect(Array.isArray(raw)).toBe(true);
        expect(raw).toHaveLength(2);
        expect(Array.isArray(raw[0])).toBe(true);
        expect(raw[1]).toBe(1);
        expect(deletedRows(raw)).toEqual([{ id: idFor(1) }]);
      });

      it('answers a delete that matched nothing the same way, with no rows', async () => {
        await load([]);

        const raw = await db.query('DELETE FROM traces WHERE pinned = false RETURNING id');

        expect(raw).toHaveLength(2);
        expect(deletedRows(raw)).toEqual([]);
      });
    });

    describe('schema drift', () => {
      it('the real traces table still has every column the query reads', async () => {
        const columns: { column_name: string }[] = await db.query(
          `SELECT column_name FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'traces'`,
        );

        if (columns.length === 0) {
          // No public.traces here — the app has never run against this
          // database. The differential test above still covers the policy.
          return;
        }

        const names = new Set(columns.map((row) => row.column_name));
        for (const needed of ['id', 'targetId', 'timestamp', 'rpcMethod', 'toolName', 'status', 'toolFailed', 'pinned']) {
          expect(names).toContain(needed);
        }
      });
    });
  });
}
