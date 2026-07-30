export interface PrunableTrace {
  id: string;
  pinned: boolean;
  timestamp: Date;
}

/**
 * Given every trace for one target, returns the IDs that should be
 * deleted: pinned traces are never returned, and only non-pinned traces
 * beyond the newest `keepPerTarget` are.
 */
export function selectTracesToPrune(traces: PrunableTrace[], keepPerTarget: number): string[] {
  const nonPinnedNewestFirst = traces
    .filter((t) => !t.pinned)
    .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());

  return nonPinnedNewestFirst.slice(keepPerTarget).map((t) => t.id);
}
