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
      ) stratified
    ) ranked
    WHERE keep_rank > $1
  )
  RETURNING id
`;
