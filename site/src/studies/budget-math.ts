import type {
  AccuracyStudyPoint,
  BudgetBracketPoint,
  ScalingStudyPoint,
  StudyTrialSummary,
  SustainableBudgetEstimate,
} from "./types.js";

function quantileSorted(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const idx = (sorted.length - 1) * q;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  const frac = idx - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

export function summarizeTrialValues(values: number[]): StudyTrialSummary {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) {
    return {
      medianMs: 0,
      p95Ms: 0,
      p99Ms: 0,
      meanMs: 0,
      minMs: 0,
      maxMs: 0,
      iqrMs: 0,
      cvPct: 0,
    };
  }
  const sorted = [...finite].sort((a, b) => a - b);
  const n = sorted.length;
  const mean = sorted.reduce((acc, v) => acc + v, 0) / n;
  const median = quantileSorted(sorted, 0.5);
  const p25 = quantileSorted(sorted, 0.25);
  const p75 = quantileSorted(sorted, 0.75);
  const p95 = quantileSorted(sorted, 0.95);
  const p99 = quantileSorted(sorted, 0.99);
  const variance =
    sorted.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / n;
  const stddev = Math.sqrt(variance);
  const cvPct = mean > 1e-9 ? (stddev / mean) * 100 : 0;

  return {
    medianMs: median,
    p95Ms: p95,
    p99Ms: p99,
    meanMs: mean,
    minMs: sorted[0],
    maxMs: sorted[n - 1],
    iqrMs: Math.max(0, p75 - p25),
    cvPct,
  };
}

/**
 * Computes sustainable body counts for each requested frame budget (e.g. [2, 4, 8] ms).
 * Strictly considers only points with status === "passed" and finite medianMs.
 * Never fabricates unmeasured extrapolation above the maximum tested body count.
 */
export function computeSustainableBudgets(
  points: ReadonlyArray<
    Pick<ScalingStudyPoint, "bodyCount" | "medianMs" | "status">
  >,
  budgetsMs: readonly number[] = [2, 4, 8],
): SustainableBudgetEstimate[] {
  const passing = points
    .filter(
      (p) =>
        p.status === "passed" &&
        Number.isFinite(p.bodyCount) &&
        p.bodyCount > 0 &&
        Number.isFinite(p.medianMs) &&
        p.medianMs >= 0,
    )
    .sort((a, b) => a.bodyCount - b.bodyCount);

  return budgetsMs.map((budgetMs): SustainableBudgetEstimate => {
    if (passing.length === 0) {
      return {
        budgetMs,
        sustainableBodies: 0,
        status: "below-min-tested",
        lowerBracket: null,
        upperBracket: null,
      };
    }

    const first = passing[0];
    if (first.medianMs > budgetMs) {
      return {
        budgetMs,
        sustainableBodies: 0,
        status: "below-min-tested",
        lowerBracket: null,
        upperBracket: { bodyCount: first.bodyCount, medianMs: first.medianMs },
      };
    }

    const last = passing[passing.length - 1];
    if (last.medianMs <= budgetMs) {
      return {
        budgetMs,
        sustainableBodies: last.bodyCount,
        status: "at-or-above-max-tested",
        lowerBracket: { bodyCount: last.bodyCount, medianMs: last.medianMs },
        upperBracket: null,
      };
    }

    // Find the highest passing point <= budgetMs followed by a point > budgetMs
    let loIdx = 0;
    for (let i = 0; i < passing.length; i++) {
      if (passing[i].medianMs <= budgetMs) {
        loIdx = i;
      } else {
        break;
      }
    }
    const lo = passing[loIdx];
    const hi = passing[Math.min(passing.length - 1, loIdx + 1)];
    const lowerBracket: BudgetBracketPoint = {
      bodyCount: lo.bodyCount,
      medianMs: lo.medianMs,
    };
    const upperBracket: BudgetBracketPoint = {
      bodyCount: hi.bodyCount,
      medianMs: hi.medianMs,
    };

    const dt = hi.medianMs - lo.medianMs;
    const t = dt > 1e-9 ? Math.max(0, Math.min(1, (budgetMs - lo.medianMs) / dt)) : 0;
    const interpolated = Math.round(
      lo.bodyCount + t * (hi.bodyCount - lo.bodyCount),
    );

    return {
      budgetMs,
      sustainableBodies: Math.max(lo.bodyCount, Math.min(hi.bodyCount, interpolated)),
      status: "interpolated",
      lowerBracket,
      upperBracket,
    };
  });
}

/**
 * Identifies the non-dominated Pareto frontier minimizing (medianMs, primaryError)
 * strictly among passing accuracy study points.
 */
export function markParetoFrontier(points: AccuracyStudyPoint[]): void {
  const passing = points
    .filter(
      (p) =>
        p.passed &&
        p.status === "passed" &&
        Number.isFinite(p.medianMs) &&
        Number.isFinite(p.primaryError),
    )
    .sort((a, b) => a.medianMs - b.medianMs || a.primaryError - b.primaryError);

  for (const p of points) {
    p.onParetoFrontier = false;
  }

  let bestErr = Infinity;
  for (const p of passing) {
    if (p.primaryError < bestErr - 1e-12) {
      p.onParetoFrontier = true;
      bestErr = p.primaryError;
    }
  }
}

/**
 * Assigns speed ranks (1 = fastest) strictly among passing points per study.
 * Non-passing points always receive rank === null.
 */
export function assignAccuracyRanks(points: AccuracyStudyPoint[]): void {
  for (const p of points) {
    p.rank = null;
  }
  const passing = points
    .filter((p) => p.passed && p.status === "passed" && Number.isFinite(p.medianMs))
    .sort((a, b) => a.medianMs - b.medianMs);
  for (let i = 0; i < passing.length; i++) {
    passing[i].rank = i + 1;
  }
}
