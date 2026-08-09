/**
 * How many rows a DELETE ... RETURNING actually removed.
 *
 * TypeORM's query() does not return one shape. A SELECT comes back as a
 * plain array of rows; an UPDATE or DELETE comes back as
 * [rows, affectedCount] — a two-element tuple whose length is 2 whether it
 * deleted nothing or ten thousand rows. The sweep read .length off that
 * tuple, so it reported "Pruned 2 non-pinned trace(s)" on every run it
 * logged at all, and its return value meant nothing.
 *
 * Both shapes are handled rather than the one this TypeORM version
 * happens to produce, because the failure mode is silent: the wrong number
 * still looks like a number.
 */
export function deletedRows<T = { id: string }>(result: unknown): T[] {
  if (!Array.isArray(result)) return [];
  if (Array.isArray(result[0])) return result[0] as T[];
  return result as T[];
}

export function countDeleted(result: unknown): number {
  return deletedRows(result).length;
}
