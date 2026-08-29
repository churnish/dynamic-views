/**
 * Batch slicing for masonry infinite scroll
 * Pure range computation — maps the flat prevCount/currCount window onto per-group entry ranges
 */

export interface BatchGroupInput {
  key: string | undefined;
  count: number;
  collapsed: boolean;
}

export interface BatchRange {
  key: string | undefined;
  start: number;
  end: number;
}

/**
 * Compute per-group entry ranges for the flat [prevCount, currCount) append window.
 * Collapsed groups do not advance the flat counter and always get an empty range.
 * Emits one range per input group (aligned by index) so callers can join ranges
 * back to their group list positionally; empty ranges have start === end.
 */
export function computeBatchRanges(
  groups: BatchGroupInput[],
  prevCount: number,
  currCount: number
): BatchRange[] {
  const ranges: BatchRange[] = [];
  let flatIndex = 0;
  for (const group of groups) {
    if (group.collapsed) {
      ranges.push({ key: group.key, start: 0, end: 0 });
      continue;
    }
    const start = Math.min(group.count, Math.max(0, prevCount - flatIndex));
    const end = Math.max(start, Math.min(group.count, currCount - flatIndex));
    ranges.push({ key: group.key, start, end });
    flatIndex += group.count;
  }
  return ranges;
}
