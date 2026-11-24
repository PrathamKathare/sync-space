/**
 * Fractional ordering helpers. Items are sorted by a float `position`; inserting between two
 * neighbours takes the midpoint so only the moved row is written.
 */
export const POSITION_STEP = 1024;
/** When neighbours are closer than this, the caller should renormalise the list. */
export const MIN_POSITION_GAP = 1e-6;

export function positionBetween(before: number | null | undefined, after: number | null | undefined): number {
  if (before == null && after == null) return POSITION_STEP;
  if (before == null) return after! - POSITION_STEP;
  if (after == null) return before + POSITION_STEP;
  return (before + after) / 2;
}

/**
 * Compute a position for an item inserted before `beforeId` within `siblings` (sorted ascending,
 * excluding the moving item). `beforeId` null/undefined appends at the end.
 */
export function positionForInsert(
  siblings: ReadonlyArray<{ id: string; position: number }>,
  beforeId: string | null | undefined,
): { position: number; needsRebalance: boolean } {
  if (!beforeId) {
    const last = siblings[siblings.length - 1];
    return { position: positionBetween(last?.position ?? null, null), needsRebalance: false };
  }
  const idx = siblings.findIndex((s) => s.id === beforeId);
  if (idx === -1) {
    const last = siblings[siblings.length - 1];
    return { position: positionBetween(last?.position ?? null, null), needsRebalance: false };
  }
  const after = siblings[idx]!.position;
  const before = idx > 0 ? siblings[idx - 1]!.position : null;
  const position = positionBetween(before, after);
  const needsRebalance = before != null && Math.abs(after - before) < MIN_POSITION_GAP * 2;
  return { position, needsRebalance };
}
