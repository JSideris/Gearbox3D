import type { BodyStateSnapshot } from "../runner/scenario-runner.js";
import {
  DEFAULT_DIVERGENCE_THRESHOLDS,
  type ComparisonMode,
  type ComparisonStepRecord,
  type ComparisonSummary,
  type DivergenceClassification,
  type DivergenceThresholds,
  type RuntimeInfoSummary,
  type RuntimeStepSideData,
  type StepDiffMetrics,
  type TimestepAlignmentDisclosure,
} from "./types.js";

function normalizeQuat(
  x: number,
  y: number,
  z: number,
  w: number,
): [number, number, number, number] {
  const len = Math.hypot(x, y, z, w);
  if (!Number.isFinite(len) || len < 1e-12) return [0, 0, 0, 1];
  return [x / len, y / len, z / len, w / len];
}

export function quaternionAngleDiffDeg(
  a: { qx: number; qy: number; qz: number; qw: number },
  b: { qx: number; qy: number; qz: number; qw: number },
): number {
  const [ax, ay, az, aw] = normalizeQuat(a.qx, a.qy, a.qz, a.qw);
  const [bx, by, bz, bw] = normalizeQuat(b.qx, b.qy, b.qz, b.qw);
  const dot = Math.abs(ax * bx + ay * by + az * bz + aw * bw);
  const clamped = Math.min(1, Math.max(0, dot));
  return 2 * Math.acos(clamped) * (180 / Math.PI);
}

export function emptyStepDiff(): StepDiffMetrics {
  return {
    maxPositionDiffM: 0,
    rmsPositionDiffM: 0,
    maxOrientationDiffDeg: 0,
    maxVelocityDiffMps: 0,
    worstBodyId: null,
    sharedBodyCount: 0,
    measurementDiffs: {},
    maxMeasurementDiff: 0,
  };
}

export function computeStepDiff(
  baseline: Pick<RuntimeStepSideData, "bodies" | "measurements">,
  candidate: Pick<RuntimeStepSideData, "bodies" | "measurements">,
): StepDiffMetrics {
  const baseById = new Map<number, BodyStateSnapshot>();
  for (const b of baseline.bodies) {
    baseById.set(b.id ?? b.internalId, b);
  }

  let sharedBodyCount = 0;
  let maxPositionDiffM = 0;
  let sumPosDistSq = 0;
  let maxOrientationDiffDeg = 0;
  let maxVelocityDiffMps = 0;
  let worstBodyId: number | null = null;

  for (const cand of candidate.bodies) {
    const key = cand.id ?? cand.internalId;
    const base = baseById.get(key);
    if (!base) continue;
    sharedBodyCount++;

    const dx = cand.x - base.x;
    const dy = cand.y - base.y;
    const dz = cand.z - base.z;
    const posDist = Math.hypot(dx, dy, dz);
    if (!Number.isFinite(posDist)) {
      maxPositionDiffM = Infinity;
      worstBodyId = key;
      sumPosDistSq = Infinity;
    } else {
      sumPosDistSq += posDist * posDist;
      if (posDist > maxPositionDiffM || worstBodyId === null) {
        if (posDist > maxPositionDiffM) {
          maxPositionDiffM = posDist;
          worstBodyId = key;
        } else if (worstBodyId === null) {
          worstBodyId = key;
        }
      }
    }

    const angDeg = quaternionAngleDiffDeg(base, cand);
    if (!Number.isFinite(angDeg)) {
      maxOrientationDiffDeg = Infinity;
    } else if (angDeg > maxOrientationDiffDeg) {
      maxOrientationDiffDeg = angDeg;
    }

    const velDist = Math.hypot(
      cand.vx - base.vx,
      cand.vy - base.vy,
      cand.vz - base.vz,
    );
    if (!Number.isFinite(velDist)) {
      maxVelocityDiffMps = Infinity;
    } else if (velDist > maxVelocityDiffMps) {
      maxVelocityDiffMps = velDist;
    }
  }

  const rmsPositionDiffM =
    sharedBodyCount > 0 ? Math.sqrt(sumPosDistSq / sharedBodyCount) : 0;

  const measurementDiffs: Record<string, number> = {};
  let maxMeasurementDiff = 0;
  const allKeys = new Set<string>([
    ...Object.keys(baseline.measurements),
    ...Object.keys(candidate.measurements),
  ]);

  for (const key of allKeys) {
    const bv = baseline.measurements[key];
    const cv = candidate.measurements[key];
    if (typeof bv !== "number" || typeof cv !== "number") continue;
    let delta: number;
    if (Number.isNaN(bv) && Number.isNaN(cv)) {
      delta = 0;
    } else {
      delta = cv - bv;
    }
    measurementDiffs[key] = delta;
    const absDelta = Math.abs(delta);
    if (!Number.isFinite(absDelta)) {
      maxMeasurementDiff = Infinity;
    } else if (absDelta > maxMeasurementDiff) {
      maxMeasurementDiff = absDelta;
    }
  }

  return {
    maxPositionDiffM,
    rmsPositionDiffM,
    maxOrientationDiffDeg,
    maxVelocityDiffMps,
    worstBodyId,
    sharedBodyCount,
    measurementDiffs,
    maxMeasurementDiff,
  };
}

export interface ClassifyInput {
  baselineAvailable: boolean;
  candidateAvailable: boolean;
  unavailableReason?: string;
  baselineFailedIds: string[];
  candidateFailedIds: string[];
  baselineFirstFailureStep: number | null;
  candidateFirstFailureStep: number | null;
  peakMaxPositionDiffM: number;
  peakMaxMeasurementDiff: number;
  thresholds?: Partial<DivergenceThresholds>;
}

export interface ClassificationOutcome {
  classification: DivergenceClassification;
  reason: string;
  failureIdsMatch: boolean;
  firstFailedInvariantStep: number | null;
}

export function classifyDivergence(input: ClassifyInput): ClassificationOutcome {
  const th: DivergenceThresholds = {
    identicalEpsilon:
      input.thresholds?.identicalEpsilon ??
      DEFAULT_DIVERGENCE_THRESHOLDS.identicalEpsilon,
    noisePositionM:
      input.thresholds?.noisePositionM ??
      DEFAULT_DIVERGENCE_THRESHOLDS.noisePositionM,
    noiseMetric:
      input.thresholds?.noiseMetric ??
      DEFAULT_DIVERGENCE_THRESHOLDS.noiseMetric,
  };

  const baseFailedSet = new Set(input.baselineFailedIds);
  const candFailedSet = new Set(input.candidateFailedIds);
  const baseFailed = baseFailedSet.size > 0;
  const candFailed = candFailedSet.size > 0;

  const failureIdsMatch =
    baseFailedSet.size === candFailedSet.size &&
    Array.from(baseFailedSet).every((id) => candFailedSet.has(id));

  let firstFailedInvariantStep: number | null = null;
  if (
    input.baselineFirstFailureStep !== null &&
    input.candidateFirstFailureStep !== null
  ) {
    firstFailedInvariantStep = Math.min(
      input.baselineFirstFailureStep,
      input.candidateFirstFailureStep,
    );
  } else {
    firstFailedInvariantStep =
      input.candidateFirstFailureStep ?? input.baselineFirstFailureStep;
  }

  if (!input.baselineAvailable || !input.candidateAvailable) {
    return {
      classification: "runtime-unavailable",
      reason:
        input.unavailableReason ??
        "Requested Baseline or Candidate runtime/binary is unavailable.",
      failureIdsMatch: false,
      firstFailedInvariantStep: null,
    };
  }

  if (!baseFailed && candFailed) {
    return {
      classification: "regression-candidate-failed",
      reason: `Candidate failed ${candFailedSet.size} check(s) [${Array.from(candFailedSet).join(", ")}] while Baseline passed all invariants.`,
      failureIdsMatch: false,
      firstFailedInvariantStep,
    };
  }

  if (baseFailed && !candFailed) {
    return {
      classification: "improvement-baseline-failed",
      reason: `Candidate passed all invariants while Baseline failed ${baseFailedSet.size} check(s) [${Array.from(baseFailedSet).join(", ")}].`,
      failureIdsMatch: false,
      firstFailedInvariantStep,
    };
  }

  if (baseFailed && candFailed) {
    return {
      classification: "both-failed",
      reason: failureIdsMatch
        ? `Both Baseline and Candidate failed the same check(s) [${Array.from(candFailedSet).join(", ")}].`
        : `Both sides failed invariants (Baseline: [${Array.from(baseFailedSet).join(", ")}]; Candidate: [${Array.from(candFailedSet).join(", ")}]).`,
      failureIdsMatch,
      firstFailedInvariantStep,
    };
  }

  if (
    input.peakMaxPositionDiffM <= th.identicalEpsilon &&
    input.peakMaxMeasurementDiff <= th.identicalEpsilon
  ) {
    return {
      classification: "identical",
      reason: `Bit-exact / indistinguishable parity (maxPosDiff=${input.peakMaxPositionDiffM.toExponential(2)} m, maxMetricDiff=${input.peakMaxMeasurementDiff.toExponential(2)}).`,
      failureIdsMatch: true,
      firstFailedInvariantStep: null,
    };
  }

  if (
    input.peakMaxPositionDiffM <= th.noisePositionM &&
    input.peakMaxMeasurementDiff <= th.noiseMetric
  ) {
    return {
      classification: "within-numerical-noise",
      reason: `Both sides satisfied all invariants within numerical noise (maxPosDiff=${input.peakMaxPositionDiffM.toExponential(2)} m, maxMetricDiff=${input.peakMaxMeasurementDiff.toExponential(2)}).`,
      failureIdsMatch: true,
      firstFailedInvariantStep: null,
    };
  }

  return {
    classification: "chaotic-divergence",
    reason: `Trajectories diverged (maxPosDiff=${input.peakMaxPositionDiffM.toFixed(4)} m, maxMetricDiff=${input.peakMaxMeasurementDiff.toFixed(4)}), but both Baseline and Candidate satisfied every physical invariant.`,
    failureIdsMatch: true,
    firstFailedInvariantStep: null,
  };
}

export function summarizeComparisonHistory(args: {
  mode: ComparisonMode;
  scenarioId: string;
  presetId: string;
  seed: number;
  targetSteps: number;
  baselineRuntime: RuntimeInfoSummary;
  candidateRuntime: RuntimeInfoSummary;
  history: ComparisonStepRecord[];
  thresholds?: Partial<DivergenceThresholds>;
  stepRatioDisclosure?: TimestepAlignmentDisclosure;
  sameBinaryEnforced: boolean;
}): ComparisonSummary {
  const th: DivergenceThresholds = {
    identicalEpsilon:
      args.thresholds?.identicalEpsilon ??
      DEFAULT_DIVERGENCE_THRESHOLDS.identicalEpsilon,
    noisePositionM:
      args.thresholds?.noisePositionM ??
      DEFAULT_DIVERGENCE_THRESHOLDS.noisePositionM,
    noiseMetric:
      args.thresholds?.noiseMetric ??
      DEFAULT_DIVERGENCE_THRESHOLDS.noiseMetric,
  };

  let firstDivergenceStep: number | null = null;
  let baselineFirstFailureStep: number | null = null;
  let candidateFirstFailureStep: number | null = null;
  const baselineFailedIds = new Set<string>();
  const candidateFailedIds = new Set<string>();

  let peakMaxPositionDiffM = 0;
  let peakRmsPositionDiffM = 0;
  let peakMaxOrientationDiffDeg = 0;
  let peakMaxVelocityDiffMps = 0;
  let peakMaxMeasurementDiff = 0;

  for (const rec of args.history) {
    if (
      firstDivergenceStep === null &&
      (rec.diff.maxPositionDiffM > th.identicalEpsilon ||
        rec.diff.maxMeasurementDiff > th.identicalEpsilon)
    ) {
      firstDivergenceStep = rec.step;
    }

    if (rec.diff.maxPositionDiffM > peakMaxPositionDiffM) {
      peakMaxPositionDiffM = rec.diff.maxPositionDiffM;
    }
    if (rec.diff.rmsPositionDiffM > peakRmsPositionDiffM) {
      peakRmsPositionDiffM = rec.diff.rmsPositionDiffM;
    }
    if (rec.diff.maxOrientationDiffDeg > peakMaxOrientationDiffDeg) {
      peakMaxOrientationDiffDeg = rec.diff.maxOrientationDiffDeg;
    }
    if (rec.diff.maxVelocityDiffMps > peakMaxVelocityDiffMps) {
      peakMaxVelocityDiffMps = rec.diff.maxVelocityDiffMps;
    }
    if (rec.diff.maxMeasurementDiff > peakMaxMeasurementDiff) {
      peakMaxMeasurementDiff = rec.diff.maxMeasurementDiff;
    }

    for (const inv of rec.baseline.failedInvariants) {
      baselineFailedIds.add(inv.id);
    }
    if (rec.baseline.firstFailure) {
      if (baselineFirstFailureStep === null) {
        baselineFirstFailureStep = rec.step;
      }
      for (const inv of rec.baseline.firstFailure.failedChecks) {
        baselineFailedIds.add(inv.id);
      }
    } else if (
      baselineFirstFailureStep === null &&
      rec.baseline.failedInvariants.length > 0
    ) {
      baselineFirstFailureStep = rec.step;
    }

    for (const inv of rec.candidate.failedInvariants) {
      candidateFailedIds.add(inv.id);
    }
    if (rec.candidate.firstFailure) {
      if (candidateFirstFailureStep === null) {
        candidateFirstFailureStep = rec.step;
      }
      for (const inv of rec.candidate.firstFailure.failedChecks) {
        candidateFailedIds.add(inv.id);
      }
    } else if (
      candidateFirstFailureStep === null &&
      rec.candidate.failedInvariants.length > 0
    ) {
      candidateFirstFailureStep = rec.step;
    }
  }

  const unavailableParts: string[] = [];
  if (!args.baselineRuntime.available) {
    unavailableParts.push(
      `Baseline (${args.baselineRuntime.buildLabel}): ${args.baselineRuntime.unavailableReason ?? "unavailable"}`,
    );
  }
  if (!args.candidateRuntime.available) {
    unavailableParts.push(
      `Candidate (${args.candidateRuntime.buildLabel}): ${args.candidateRuntime.unavailableReason ?? "unavailable"}`,
    );
  }
  const unavailableReason =
    unavailableParts.length > 0 ? unavailableParts.join(" | ") : undefined;

  const outcome = classifyDivergence({
    baselineAvailable: args.baselineRuntime.available,
    candidateAvailable: args.candidateRuntime.available,
    unavailableReason,
    baselineFailedIds: Array.from(baselineFailedIds),
    candidateFailedIds: Array.from(candidateFailedIds),
    baselineFirstFailureStep,
    candidateFirstFailureStep,
    peakMaxPositionDiffM,
    peakMaxMeasurementDiff,
    thresholds: th,
  });

  const lastRec = args.history[args.history.length - 1];
  const sameBinaryVerified =
    args.baselineRuntime.available &&
    args.candidateRuntime.available &&
    args.baselineRuntime.buildHash !== "missing" &&
    args.baselineRuntime.buildHash !== "unknown" &&
    args.baselineRuntime.buildHash === args.candidateRuntime.buildHash;

  return {
    mode: args.mode,
    scenarioId: args.scenarioId,
    presetId: args.presetId,
    seed: args.seed,
    targetSteps: args.targetSteps,
    completedSteps: lastRec ? lastRec.step : 0,
    baselineRuntime: args.baselineRuntime,
    candidateRuntime: args.candidateRuntime,
    classification: outcome.classification,
    reason: outcome.reason,
    ...(unavailableReason ? { unavailableReason } : {}),
    firstDivergenceStep,
    firstFailedInvariantStep: outcome.firstFailedInvariantStep,
    baselineFirstFailureStep,
    candidateFirstFailureStep,
    failureIdsMatch: outcome.failureIdsMatch,
    baselineFailedIds: Array.from(baselineFailedIds),
    candidateFailedIds: Array.from(candidateFailedIds),
    peakMaxPositionDiffM,
    peakRmsPositionDiffM,
    peakMaxOrientationDiffDeg,
    peakMaxVelocityDiffMps,
    peakMaxMeasurementDiff,
    finalDiff: lastRec ? lastRec.diff : emptyStepDiff(),
    ...(args.stepRatioDisclosure
      ? { stepRatioDisclosure: args.stepRatioDisclosure }
      : {}),
    sameBinaryEnforced: args.sameBinaryEnforced,
    sameBinaryVerified,
  };
}
