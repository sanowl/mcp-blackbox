/**
 * The stratified retention policy, expressed as one statement.
 *
 * The inner window ranks each non-pinned trace within its own shape
 * (method, tool, status, tool-failure), newest first — that rank is the
 * trace's depth in its stratum. The outer window then orders every trace
 * in the target by depth first and recency second, so all the depth-0
 * traces come before any depth-1 trace. Keeping the first N of that
 * ordering is exactly the round robin across strata that
 * selectSurvivors implements in TypeScript.
 *
 * Doing it in two windows rather than in Node keeps the property the
 * single-query rewrite was for: nothing crosses the wire except the ids
 * that were deleted, whatever the table size.
 *
 * Only targets that are actually over budget enter the windows. A target
 * at or under its budget cannot produce a keep_rank past it, so the
 * pre-filter cannot change the outcome — it just stops a sweep every five
 * minutes from sorting every non-pinned trace in the table to discover
 * that almost none of them were candidates. prune-query.pg.spec.ts holds
 * both halves of that claim: same answer as the reference implementation,
 * on data where some targets are over budget and some are not.
 */
export const PRUNE_TRACES_SQL = `
  DELETE FROM traces
  WHERE id IN (
    SELECT id FROM (
      SELECT id,
             ROW_NUMBER() OVER (
               PARTITION BY "targetId"
               ORDER BY depth ASC, timestamp DESC, id DESC
             ) AS keep_rank
      FROM (
        SELECT id,
               "targetId",
               timestamp,
               ROW_NUMBER() OVER (
                 PARTITION BY "targetId", "rpcMethod", "toolName", status, "toolFailed"
                 ORDER BY timestamp DESC, id DESC
               ) AS depth
        FROM traces
        WHERE pinned = false
          AND "targetId" IN (
            SELECT "targetId"
            FROM traces
            WHERE pinned = false
            GROUP BY "targetId"
            HAVING COUNT(*) > $1
          )
      ) stratified
    ) ranked
    WHERE keep_rank > $1
  )
  RETURNING id
`;

/**
 * Deletes pinned traces past a maximum age, when one is configured.
 *
 * Pinning is what makes an error trace survive the sweep, and until now
 * that was unconditional and forever: a target failing the same way in a
 * loop pinned every failure, and nothing ever removed one. The store grew
 * without bound in exactly the situation where it grows fastest.
 *
 * Off by default, because "errors are kept forever" is the promise the
 * recorder was built on and quietly breaking it would be worse than the
 * unbounded growth. A deployment that would rather bound it sets
 * PINNED_MAX_AGE_DAYS.
 */
export const PRUNE_AGED_PINS_SQL = `
  DELETE FROM traces
  WHERE pinned = true
    AND timestamp < NOW() - ($1 || ' days')::interval
  RETURNING id
`;
