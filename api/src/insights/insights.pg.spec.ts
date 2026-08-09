import { DataSource, QueryRunner } from 'typeorm';
import { OVERALL_STATS_SQL, TOOL_STATS_SQL, toOverallStats, toToolStats } from './stats-query';
import { SESSIONS_SQL, toSessionSummary } from './sessions-query';

/**
 * The percentiles and the session rollup are computed by Postgres, so a
 * stubbed query builder would only assert that this file still contains the
 * strings this file contains. These run against a real database with known
 * fixtures, so the numbers are the numbers.
 *
 * Needs a Postgres, the same way prune-query.pg.spec.ts does:
 * TEST_DATABASE_URL or DATABASE_URL locally, and REQUIRE_PG_TESTS in CI so
 * a skip is a failure rather than a silence.
 */

const connectionString = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const SCHEMA = 'insights_spec';

interface Row {
  id: string;
  targetId: string;
  minutesAgo: number;
  rpcMethod?: string | null;
  toolName?: string | null;
  status?: string;
  toolFailed?: boolean;
  latencyMs?: number;
  sessionId?: string | null;
}

if (!connectionString) {
  describe('insights against Postgres', () => {
    if (process.env.REQUIRE_PG_TESTS === '1') {
      it('must run, and cannot: no TEST_DATABASE_URL or DATABASE_URL is set', () => {
        throw new Error('REQUIRE_PG_TESTS=1 but no Postgres connection string was provided');
      });
    } else {
      it.skip('skipped: set TEST_DATABASE_URL or DATABASE_URL to run the insights queries', () => undefined);
    }
  });
} else {
  describe('insights against Postgres', () => {
    let dataSource: DataSource;
    let db: QueryRunner;

    beforeAll(async () => {
      dataSource = new DataSource({ type: 'postgres', url: connectionString, entities: [] });
      await dataSource.initialize();
      db = dataSource.createQueryRunner();
      await db.connect();

      await db.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
      await db.query(`CREATE SCHEMA ${SCHEMA}`);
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
          "latencyMs" int NOT NULL,
          "sessionId" text
        )
      `);
    }, 30000);

    afterAll(async () => {
      if (!dataSource?.isInitialized) return;
      await db.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
      await db.release();
      await dataSource.destroy();
    });

    async function load(rows: Row[]) {
      await db.query('TRUNCATE traces');
      for (const row of rows) {
        await db.query(
          `INSERT INTO traces (id, "targetId", timestamp, "rpcMethod", "toolName", status, "toolFailed", "latencyMs", "sessionId")
           VALUES ($1, $2, NOW() - ($3 || ' minutes')::interval, $4, $5, $6, $7, $8, $9)`,
          [
            row.id,
            row.targetId,
            row.minutesAgo,
            // `in` rather than ??, so a fixture can say null and mean null
            'rpcMethod' in row ? row.rpcMethod : 'tools/call',
            'toolName' in row ? row.toolName : 'search',
            row.status ?? 'ok',
            row.toolFailed ?? false,
            row.latencyMs ?? 10,
            row.sessionId ?? null,
          ],
        );
      }
    }

    const rowsOf = (result: unknown): Record<string, unknown>[] =>
      Array.isArray(result) && Array.isArray(result[0]) ? (result[0] as any) : ((result ?? []) as any);

    const overall = async (targetId: string, windowMinutes: number) =>
      toOverallStats(rowsOf(await db.query(OVERALL_STATS_SQL, [targetId, windowMinutes]))[0]);

    const byTool = async (targetId: string, windowMinutes: number) =>
      rowsOf(await db.query(TOOL_STATS_SQL, [targetId, windowMinutes])).map(toToolStats);

    const sessions = async (targetId: string, limit = 50) =>
      rowsOf(await db.query(SESSIONS_SQL, [targetId, limit])).map(toSessionSummary);

    describe('overall stats', () => {
      it('counts calls, errors and tool failures', async () => {
        await load([
          { id: 'a', targetId: 't1', minutesAgo: 1 },
          { id: 'b', targetId: 't1', minutesAgo: 2, status: 'error' },
          { id: 'c', targetId: 't1', minutesAgo: 3, toolFailed: true },
          { id: 'd', targetId: 't2', minutesAgo: 1, status: 'error' },
        ]);

        expect(await overall('t1', 60)).toMatchObject({
          calls: 3,
          errors: 1,
          toolFailures: 1,
          errorRate: 0.3333,
        });
      });

      it('computes percentiles the way a percentile is meant to work', async () => {
        // 1..100ms: p50 is 50.5 → 51 rounded, p95 is 95.05 → 95, p99 99.01 → 99
        await load(
          Array.from({ length: 100 }, (_, index) => ({
            id: `l${index}`,
            targetId: 't1',
            minutesAgo: 1,
            latencyMs: index + 1,
          })),
        );

        const stats = await overall('t1', 60);

        expect(stats.p50).toBe(51);
        expect(stats.p95).toBe(95);
        expect(stats.p99).toBe(99);
        expect(stats.maxLatencyMs).toBe(100);
      });

      it('excludes anything outside the window', async () => {
        await load([
          { id: 'recent', targetId: 't1', minutesAgo: 5 },
          { id: 'old', targetId: 't1', minutesAgo: 500 },
        ]);

        expect((await overall('t1', 60)).calls).toBe(1);
        expect((await overall('t1', 600)).calls).toBe(2);
      });

      it('counts distinct sessions and ignores traces without one', async () => {
        await load([
          { id: 'a', targetId: 't1', minutesAgo: 1, sessionId: 's1' },
          { id: 'b', targetId: 't1', minutesAgo: 1, sessionId: 's1' },
          { id: 'c', targetId: 't1', minutesAgo: 1, sessionId: 's2' },
          { id: 'd', targetId: 't1', minutesAgo: 1, sessionId: null },
        ]);

        expect((await overall('t1', 60)).sessions).toBe(2);
      });

      it('is all zeroes and null percentiles for a target with nothing in the window', async () => {
        await load([{ id: 'a', targetId: 't1', minutesAgo: 900 }]);

        expect(await overall('t1', 60)).toMatchObject({ calls: 0, errors: 0, errorRate: 0, p50: null });
      });
    });

    describe('stats per tool', () => {
      it('groups by method and tool, busiest first', async () => {
        await load([
          ...Array.from({ length: 5 }, (_, i) => ({ id: `s${i}`, targetId: 't1', minutesAgo: 1, toolName: 'search' })),
          { id: 'w1', targetId: 't1', minutesAgo: 1, toolName: 'write', status: 'error' },
          { id: 'l1', targetId: 't1', minutesAgo: 1, rpcMethod: 'tools/list', toolName: null },
        ]);

        const stats = await byTool('t1', 60);

        expect(stats[0]).toMatchObject({ toolName: 'search', calls: 5, errors: 0 });
        expect(stats.find((s) => s.toolName === 'write')).toMatchObject({ calls: 1, errors: 1, errorRate: 1 });
        expect(stats.find((s) => s.rpcMethod === 'tools/list')).toMatchObject({ toolName: null, calls: 1 });
      });

      it('keeps the numbers of one target out of another', async () => {
        await load([
          { id: 'a', targetId: 't1', minutesAgo: 1, toolName: 'search' },
          { id: 'b', targetId: 't2', minutesAgo: 1, toolName: 'search' },
        ]);

        expect(await byTool('t1', 60)).toHaveLength(1);
        expect((await byTool('t1', 60))[0].calls).toBe(1);
      });
    });

    describe('sessions', () => {
      it('summarises each session, most recently active first', async () => {
        await load([
          { id: 'a', targetId: 't1', minutesAgo: 30, sessionId: 'old-session', toolName: 'search' },
          { id: 'b', targetId: 't1', minutesAgo: 25, sessionId: 'old-session', toolName: 'write' },
          { id: 'c', targetId: 't1', minutesAgo: 5, sessionId: 'new-session', status: 'error' },
        ]);

        const summaries = await sessions('t1');

        expect(summaries.map((s) => s.sessionId)).toEqual(['new-session', 'old-session']);
        expect(summaries[1]).toMatchObject({ calls: 2, errors: 0 });
        expect(summaries[1].tools.sort()).toEqual(['search', 'write']);
        expect(summaries[0]).toMatchObject({ calls: 1, errors: 1 });
      });

      it('measures how long a session ran', async () => {
        await load([
          { id: 'a', targetId: 't1', minutesAgo: 10, sessionId: 's' },
          { id: 'b', targetId: 't1', minutesAgo: 5, sessionId: 's' },
        ]);

        const [summary] = await sessions('t1');

        expect(summary.durationMs).toBeGreaterThanOrEqual(299_000);
        expect(summary.durationMs).toBeLessThanOrEqual(301_000);
      });

      it('leaves out traces that were never part of a session', async () => {
        await load([{ id: 'a', targetId: 't1', minutesAgo: 1, sessionId: null }]);
        expect(await sessions('t1')).toEqual([]);
      });

      it('honours the limit', async () => {
        await load(
          Array.from({ length: 10 }, (_, i) => ({
            id: `s${i}`,
            targetId: 't1',
            minutesAgo: i + 1,
            sessionId: `session-${i}`,
          })),
        );

        expect(await sessions('t1', 3)).toHaveLength(3);
      });

      it('does not report a tool list of nulls for calls that named no tool', async () => {
        await load([{ id: 'a', targetId: 't1', minutesAgo: 1, sessionId: 's', rpcMethod: 'initialize', toolName: null }]);

        expect((await sessions('t1'))[0]).toMatchObject({ tools: [], methods: ['initialize'] });
      });
    });
  });
}
