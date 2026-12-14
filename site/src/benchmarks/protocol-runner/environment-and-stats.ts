import { detectRuntimeIsolation } from "../../runner/engine-loader.js";
import type {
  BenchmarkAggregateStats,
  BenchmarkEnvironmentInfo,
  BenchmarkResultRecord,
  BenchmarkTrialRecord,
  BenchmarkVariability,
} from "../types.js";

export function nowMs(): number {
  return typeof performance !== "undefined" &&
    typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

export function probeTimerResolutionUs(samples = 48): number {
  const deltas: number[] = [];
  let guard = 0;
  while (deltas.length < samples && guard < 200000) {
    const t0 = nowMs();
    let t1 = nowMs();
    while (t1 === t0 && guard < 200000) {
      t1 = nowMs();
      guard++;
    }
    const diff = t1 - t0;
    if (diff > 0) deltas.push(diff * 1000); // ms -> us
    guard++;
  }
  if (deltas.length === 0) return 100;
  deltas.sort((a, b) => a - b);
  const p10 = deltas[Math.floor(deltas.length * 0.1)] ?? deltas[0];
  return Math.max(0.5, Math.min(1000, Math.round(p10 * 10) / 10));
}

export function detectBenchmarkEnvironment(
  timerResolutionOverrideUs?: number,
): BenchmarkEnvironmentInfo {
  const isBrowser = typeof window !== "undefined";
  const iso = detectRuntimeIsolation();
  const workerAvailable = typeof Worker !== "undefined";
  const timerResolutionUs =
    timerResolutionOverrideUs !== undefined
      ? timerResolutionOverrideUs
      : probeTimerResolutionUs();

  let userAgent = "";
  let nodeVersion = "";
  let platform = "unknown";
  let hardwareConcurrency = 1;

  if (isBrowser) {
    userAgent = typeof navigator !== "undefined" ? navigator.userAgent : "";
    platform =
      typeof navigator !== "undefined" ? navigator.platform || "web" : "web";
    hardwareConcurrency =
      typeof navigator !== "undefined" && navigator.hardwareConcurrency
        ? navigator.hardwareConcurrency
        : 1;
  } else if (typeof process !== "undefined") {
    nodeVersion = process.version;
    platform = `${process.platform}-${process.arch}`;
    userAgent = `Node.js/${process.version} (${process.platform}; ${process.arch})`;
    // Avoid static import of node:os so browser bundles remain 100% DOM/Node-free
    hardwareConcurrency =
      typeof navigator !== "undefined" && navigator.hardwareConcurrency
        ? navigator.hardwareConcurrency
        : 1;
  }

  return {
    runtime: isBrowser ? "browser" : "node",
    userAgent,
    nodeVersion,
    platform,
    hardwareConcurrency,
    referenceHardware: `${platform} (${hardwareConcurrency} logical cores)`,
    crossOriginIsolated: iso.crossOriginIsolated,
    sharedArrayBuffer: iso.sharedArrayBuffer,
    workerAvailable,
    timerResolutionUs,
  };
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const idx = (sorted.length - 1) * q;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  const frac = idx - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

export function computeStats(samples: number[]): {
  median: number;
  p95: number;
  p99: number;
  mean: number;
  min: number;
  max: number;
} {
  if (samples.length === 0) {
    return { median: 0, p95: 0, p99: 0, mean: 0, min: 0, max: 0 };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  let sum = 0;
  for (const s of sorted) sum += s;
  return {
    median: quantile(sorted, 0.5),
    p95: quantile(sorted, 0.95),
    p99: quantile(sorted, 0.99),
    mean: sum / sorted.length,
    min: sorted[0],
    max: sorted[sorted.length - 1],
  };
}

export function computeVariability(
  trialMedians: number[],
): BenchmarkVariability {
  if (trialMedians.length === 0) {
    return {
      trialMinMs: 0,
      trialMaxMs: 0,
      trialIqrMs: 0,
      trialStddevMs: 0,
      trialCvPct: 0,
    };
  }
  const sorted = [...trialMedians].sort((a, b) => a - b);
  const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length;
  let sq = 0;
  for (const v of sorted) {
    const d = v - mean;
    sq += d * d;
  }
  const stddev = Math.sqrt(sq / sorted.length);
  const q1 = quantile(sorted, 0.25);
  const q3 = quantile(sorted, 0.75);
  return {
    trialMinMs: sorted[0],
    trialMaxMs: sorted[sorted.length - 1],
    trialIqrMs: Math.max(0, q3 - q1),
    trialStddevMs: stddev,
    trialCvPct: mean > 1e-9 ? (stddev / mean) * 100 : 0,
  };
}

export function rotateLeft<T>(arr: readonly T[], shift: number): T[] {
  if (arr.length === 0) return [];
  const s = ((shift % arr.length) + arr.length) % arr.length;
  return [...arr.slice(s), ...arr.slice(0, s)];
}

export function enrichWorkloadMeasurements(
  workloadId: string,
  base: Record<string, number>,
  medianMs: number,
  p95Ms: number,
  p99Ms: number,
): Record<string, number> {
  const safeMs = Math.max(1e-6, medianMs);
  const out: Record<string, number> = {
    ...base,
    stepMedianMs: medianMs,
    stepP95Ms: p95Ms,
    stepP99Ms: p99Ms,
  };
  if (workloadId === "separated-free-fall") {
    out.bodiesPerMs = 2000 / safeMs;
  } else if (workloadId === "independent-collision-pairs") {
    out.manifoldsPerMs = 400 / safeMs;
  } else if (workloadId === "spring-lattice") {
    out.constraintsPerMs = 210 / safeMs;
  } else if (workloadId === "batched-spatial-queries") {
    out.batchMedianMs = medianMs;
    out.batchP95Ms = p95Ms;
    out.batchP99Ms = p99Ms;
    out.queriesPerSec = (1000 / safeMs) * 1000;
  }
  return out;
}

export function aggregateTrials(
  workloadId: string,
  trials: BenchmarkTrialRecord[],
): BenchmarkAggregateStats {
  const medians = trials.map((t) => t.medianMs);
  const p95s = trials.map((t) => t.p95Ms);
  const p99s = trials.map((t) => t.p99Ms);
  const means = trials.map((t) => t.meanMs);

  const aggMedian = computeStats(medians).median;
  const aggP95 = computeStats(p95s).median;
  const aggP99 = computeStats(p99s).median;
  const aggMean = means.reduce((a, b) => a + b, 0) / Math.max(1, means.length);
  const variability = computeVariability(medians);

  const last = trials[trials.length - 1];
  const sampleCount = trials.reduce((acc, t) => acc + t.sampleCount, 0);

  // Average numeric measurements across trials for stable aggregate summary
  const measKeys = Object.keys(last.measurements);
  const mergedMeas: Record<string, number> = {};
  for (const key of measKeys) {
    const vals = trials
      .map((t) => t.measurements[key])
      .filter((v) => Number.isFinite(v));
    if (vals.length > 0) {
      mergedMeas[key] = computeStats(vals).median;
    }
  }
  const measurements = enrichWorkloadMeasurements(
    workloadId,
    mergedMeas,
    aggMedian,
    aggP95,
    aggP99,
  );

  // If any trial failed an invariant, surface the failing invariants
  const failingTrial = trials.find((t) => !t.passed);
  const invariants = failingTrial ? failingTrial.invariants : last.invariants;

  return {
    timingGranularity: last.timingGranularity,
    batchSize: last.batchSize,
    sampleCount,
    medianMs: aggMedian,
    p95Ms: aggP95,
    p99Ms: aggP99,
    meanMs: aggMean,
    activeBodies: last.activeBodies,
    sleepingBodies: last.sleepingBodies,
    memoryBytes: last.memoryBytes,
    variability,
    measurements,
    invariants,
  };
}

export function assignRankings(results: BenchmarkResultRecord[]): void {
  // Rank strictly per (workloadId, actualMode) over status === "passed" only
  const buckets = new Map<string, BenchmarkResultRecord[]>();
  for (const r of results) {
    if (r.status === "passed" && r.aggregate) {
      const key = `${r.workloadId}::${r.actualMode}`;
      const list = buckets.get(key) ?? [];
      list.push(r);
      buckets.set(key, list);
    } else {
      r.rank = null;
      if (!r.rankingExclusionReason) {
        r.rankingExclusionReason = `Excluded due to status "${r.status}".`;
      }
    }
  }

  for (const list of buckets.values()) {
    list.sort((a, b) => a.aggregate!.medianMs - b.aggregate!.medianMs);
    for (let i = 0; i < list.length; i++) {
      list[i].rank = i + 1;
      list[i].rankingExclusionReason = null;
    }
  }
}
