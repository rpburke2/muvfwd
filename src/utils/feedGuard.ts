/**
 * Shared, pure feed-reduction guard used by ingestion and publishing.
 *
 * A run is only blocked when the previous dataset was large enough to make the
 * ratio meaningful, the absolute reduction is material, and the reduction is
 * greater than the configured ratio. The strict `>` on the ratio preserves the
 * existing policy boundaries.
 */

export interface FeedReductionPolicy {
  minimumPreviousJobs: number;
  minimumAbsoluteDrop: number;
  maxDropRatio: number;
}

export interface UnsafeFeedReduction {
  reduction: number;
  reductionRatio: number;
}

export function getUnsafeFeedReduction(
  previousCount: number,
  nextCount: number,
  policy: FeedReductionPolicy,
): UnsafeFeedReduction | null {
  if (previousCount <= 0) return null;

  if (previousCount < policy.minimumPreviousJobs) {
    return null;
  }

  const reduction = previousCount - nextCount;

  if (reduction <= 0) return null;

  if (reduction < policy.minimumAbsoluteDrop) return null;

  const reductionRatio = reduction / previousCount;

  return reductionRatio > policy.maxDropRatio
    ? { reduction, reductionRatio }
    : null;
}
