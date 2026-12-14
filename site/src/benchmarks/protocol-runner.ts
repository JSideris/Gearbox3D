import { BUILD_METADATA } from "virtual:build-metadata";
import {
  ADAPTER_DESCRIPTORS,
  ENGINE_IDS,
  getAdapterStartupMs,
  loadAdapter,
} from "../adapters/registry.js";
import {
  UnsupportedCapabilityError,
  type AdapterWorld,
  type AdapterWorldConfig,
  type DisclosedEngineSettings,
  type EngineId,
  type PhysicsEngineAdapter,
} from "../adapters/types.js";
import { detectRuntimeIsolation } from "../runner/engine-loader.js";
import { createSeededRng } from "../scenarios/prng.js";
import type { InvariantResult } from "../scenarios/types.js";
import type {
  BenchmarkAggregateStats,
  BenchmarkEnvironmentInfo,
  BenchmarkProfile,
  BenchmarkResultRecord,
  BenchmarkSuiteOptions,
  BenchmarkSuiteReportV1,
  BenchmarkTrialRecord,
  BenchmarkVariability,
  BenchmarkWorkloadDefinition,
  LadderAttemptRecord,
  TimingGranularity,
} from "./types.js";
import { BENCHMARK_WORKLOADS, getBenchmarkWorkload } from "./workloads/index.js";

function nowMs(): number {
  return typeof performance !== "undefined" &&
    typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function yieldMacrotask(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const err = new Error("Benchmark suite aborted.");
    err.name = "AbortError";
    throw err;
  }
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
    platform = typeof navigator !== "undefined" ? navigator.platform || "web" : "web";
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

function computeStats(samples: number[]): {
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

function computeVariability(trialMedians: number[]): BenchmarkVariability {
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

function rotateLeft<T>(arr: readonly T[], shift: number): T[] {
  if (arr.length === 0) return [];
  const s = ((shift % arr.length) + arr.length) % arr.length;
  return [...arr.slice(s), ...arr.slice(0, s)];
}

function resolveWorldConfig(
  workload: BenchmarkWorkloadDefinition,
  profile: BenchmarkProfile,
  overrideConfig?: Partial<AdapterWorldConfig>,
): AdapterWorldConfig {
  if (profile === "defaults") {
    return {
      gravity: workload.matchedWorkloadConfig.gravity ?? [0, -9.81, 0],
      dt: workload.dt,
      useEngineDefaults: true,
    };
  }
  return {
    ...workload.matchedWorkloadConfig,
    ...(overrideConfig ?? {}),
    dt: workload.dt,
    useEngineDefaults: false,
  };
}

function enrichWorkloadMeasurements(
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

interface SingleExecutionOutput {
  validationFailed: boolean;
  validationInvariants: InvariantResult[];
  disclosedSettings: DisclosedEngineSettings;
  trial: BenchmarkTrialRecord | null;
  warmupMs: number;
}

function executeSingleTrial(params: {
  adapter: PhysicsEngineAdapter;
  engineId: EngineId;
  workload: BenchmarkWorkloadDefinition;
  profile: BenchmarkProfile;
  worldConfig: AdapterWorldConfig;
  seed: number;
  trialIndex: number;
  runOrderPosition: number;
  timerResolutionUs: number;
  warmupStepsOverride?: number;
  steadyStepsOverride?: number;
  skipWarmup?: boolean;
  precomputedBatch?: { granularity: TimingGranularity; batchSize: number };
}): SingleExecutionOutput {
  const {
    adapter,
    engineId,
    workload,
    profile,
    worldConfig,
    seed,
    trialIndex,
    runOrderPosition,
    timerResolutionUs,
  } = params;

  const warmupSteps =
    params.warmupStepsOverride !== undefined
      ? params.warmupStepsOverride
      : workload.warmupSteps > 0
        ? workload.warmupSteps
        : 20;
  const steadySteps =
    params.steadyStepsOverride !== undefined
      ? params.steadyStepsOverride
      : workload.steadySteps;

  // 1. Throwaway JIT/allocator warm-up on a separate world, then destroy cleanly
  let warmupMs = 0;
  let estStepMs = 1.0;
  if (!params.skipWarmup && warmupSteps > 0) {
    const warmWorld = adapter.createWorld(worldConfig);
    try {
      const warmState = workload.setup(warmWorld, {
        seed,
        rng: createSeededRng(seed),
        dt: workload.dt,
        profile,
        engineId,
      });
      const stepWarm = workload.runStep
        ? (s: number) => workload.runStep!(warmWorld, warmState, s)
        : () => warmWorld.step();
      const wt0 = nowMs();
      for (let s = 1; s <= warmupSteps; s++) {
        stepWarm(s);
      }
      warmupMs = Math.max(0, nowMs() - wt0);
      estStepMs = warmupMs / warmupSteps;
    } finally {
      warmWorld.destroy();
    }
  }

  // 2. Adaptive timer-resolution batching decision
  let timingGranularity: TimingGranularity = "per-step";
  let batchSize = 1;
  if (params.precomputedBatch) {
    timingGranularity = params.precomputedBatch.granularity;
    batchSize = params.precomputedBatch.batchSize;
  } else {
    const minBracketMs = Math.max(1.0, (timerResolutionUs / 1000) * 10);
    if (estStepMs < minBracketMs && steadySteps >= 4) {
      batchSize = Math.max(
        2,
        Math.min(
          32,
          steadySteps,
          Math.ceil(minBracketMs / Math.max(0.001, estStepMs)),
        ),
      );
      timingGranularity = "batched";
    }
  }

  // 3. Fresh world setup at step = 0 + pre-timing validation
  const setupT0 = nowMs();
  const world: AdapterWorld = adapter.createWorld(worldConfig);
  try {
    const state = workload.setup(world, {
      seed,
      rng: createSeededRng(seed),
      dt: workload.dt,
      profile,
      engineId,
    });
    const worldSetupMs = Math.max(0, nowMs() - setupT0);
    const disclosedSettings = world.getEffectiveSettings();
    if (workload.describeTimingBoundary) {
      disclosedSettings.timingBoundary = workload.describeTimingBoundary(
        engineId,
        disclosedSettings.timingBoundary,
      );
    }

    const validationInvariants = workload.validateInitialState(world, state);
    if (validationInvariants.some((inv) => !inv.passed)) {
      return {
        validationFailed: true,
        validationInvariants,
        disclosedSettings,
        trial: null,
        warmupMs,
      };
    }

    // 4. Steady-state timed execution (pure step boundary, zero rendering, zero diagnostics)
    const stepFn = workload.runStep
      ? (s: number) => workload.runStep!(world, state, s)
      : () => world.step();

    const sampleDurations: number[] = [];
    const needsSeparateFidelityPass =
      Boolean(workload.sampleStep) && timingGranularity === "batched";

    if (timingGranularity === "per-step") {
      for (let s = 1; s <= steadySteps; s++) {
        const t0 = nowMs();
        stepFn(s);
        const dtMs = Math.max(0, nowMs() - t0);
        sampleDurations.push(dtMs);
        if (workload.sampleStep) {
          workload.sampleStep(world, state, s);
        }
      }
    } else {
      let s = 0;
      while (s < steadySteps) {
        const chunk = Math.min(batchSize, steadySteps - s);
        const t0 = nowMs();
        for (let k = 1; k <= chunk; k++) {
          stepFn(s + k);
        }
        const elapsed = Math.max(0, nowMs() - t0);
        sampleDurations.push(elapsed / chunk);
        s += chunk;
      }
    }

    const activeBodies = world.getActiveBodyCount();
    const sleepingBodies = world.getSleepingBodyCount();
    const memoryBytes = Math.max(
      world.getMemoryUsage(),
      adapter.getMemoryBytes?.() ?? 0,
    );

    // 5. Measure & evaluate fidelity (using dedicated step-by-step pass if batched & sampleStep is required)
    let rawMeasurements: Record<string, number>;
    let invariants: InvariantResult[];

    if (needsSeparateFidelityPass) {
      const fidWorld = adapter.createWorld(worldConfig);
      try {
        const fidState = workload.setup(fidWorld, {
          seed,
          rng: createSeededRng(seed),
          dt: workload.dt,
          profile,
          engineId,
        });
        const fidStep = workload.runStep
          ? (st: number) => workload.runStep!(fidWorld, fidState, st)
          : () => fidWorld.step();
        for (let s = 1; s <= steadySteps; s++) {
          fidStep(s);
          workload.sampleStep!(fidWorld, fidState, s);
        }
        rawMeasurements = workload.measure(fidWorld, fidState, steadySteps);
        invariants = workload.evaluateFidelity(
          fidWorld,
          fidState,
          rawMeasurements,
          steadySteps,
          profile,
        );
      } finally {
        fidWorld.destroy();
      }
    } else {
      rawMeasurements = workload.measure(world, state, steadySteps);
      invariants = workload.evaluateFidelity(
        world,
        state,
        rawMeasurements,
        steadySteps,
        profile,
      );
    }

    const stats = computeStats(sampleDurations);
    const measurements = enrichWorkloadMeasurements(
      workload.id,
      rawMeasurements,
      stats.median,
      stats.p95,
      stats.p99,
    );
    const passed = invariants.every((inv) => inv.passed);

    const trial: BenchmarkTrialRecord = {
      trialIndex,
      runOrderPosition,
      timingGranularity,
      batchSize,
      sampleCount: sampleDurations.length,
      medianMs: stats.median,
      p95Ms: stats.p95,
      p99Ms: stats.p99,
      meanMs: stats.mean,
      minMs: stats.min,
      maxMs: stats.max,
      ...(timingGranularity === "batched"
        ? {
            batchAvgStepMs: stats.mean,
            batchCount: sampleDurations.length,
          }
        : {
            stepMedianMs: stats.median,
            stepP95Ms: stats.p95,
            stepP99Ms: stats.p99,
          }),
      worldSetupMs,
      warmupMs,
      activeBodies,
      sleepingBodies,
      memoryBytes,
      measurements,
      invariants,
      passed,
    };

    return {
      validationFailed: false,
      validationInvariants,
      disclosedSettings,
      trial,
      warmupMs,
    };
  } finally {
    world.destroy();
  }
}

function aggregateTrials(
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

function assignRankings(results: BenchmarkResultRecord[]): void {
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

export async function runBenchmarkSuite(
  options: BenchmarkSuiteOptions = {},
): Promise<BenchmarkSuiteReportV1> {
  const profile: BenchmarkProfile = options.profile ?? "matched-workload";
  const requestedMode = options.requestedMode ?? "st";
  const trials = Math.max(1, Math.trunc(options.trials ?? 3));
  const seed = Math.max(0, Math.trunc(options.seed ?? 1));
  const selectedEngines: EngineId[] =
    options.engines && options.engines.length > 0
      ? [...options.engines]
      : [...ENGINE_IDS];

  const availableWorkloads = options.customWorkloads ?? BENCHMARK_WORKLOADS;
  const workloads: BenchmarkWorkloadDefinition[] =
    options.workloadIds && options.workloadIds.length > 0
      ? options.workloadIds.map((id) => {
          const w =
            availableWorkloads.find((item) => item.id === id) ??
            getBenchmarkWorkload(id);
          if (!w) throw new Error(`Unknown benchmark workload: "${id}"`);
          return w;
        })
      : [...availableWorkloads];

  const environment = detectBenchmarkEnvironment(
    options.timerResolutionOverrideUs,
  );
  const runOrder: EngineId[][] = [];
  for (let t = 0; t < trials; t++) {
    runOrder.push(rotateLeft(selectedEngines, t));
  }

  // Lazy-load and initialize selected adapters once, recording startupMs separately
  const loadedAdapters = new Map<
    EngineId,
    {
      adapter: PhysicsEngineAdapter;
      actualMode: "st" | "mt";
      startupMs: number;
      mtUnsupportedReason?: string;
    }
  >();

  const adapterLoader = options.customLoadAdapter ?? loadAdapter;
  const totalCells = workloads.length * selectedEngines.length;
  let completedCells = 0;

  for (const engineId of selectedEngines) {
    throwIfAborted(options.signal);
    options.onProgress?.({
      completedCells,
      totalCells,
      workloadId: workloads[0]?.id ?? "",
      workloadTitle: workloads[0]?.title ?? "",
      engineId,
      trialIndex: 0,
      totalTrials: trials,
      phase: "loading",
      runOrderForTrial: runOrder[0] ?? selectedEngines,
    });
    await yieldMacrotask();

    const adapter = await adapterLoader(engineId);
    const loadMs = getAdapterStartupMs(engineId);
    const initRes = await adapter.init({ mode: requestedMode });
    const startupMs = loadMs + (initRes.startupMs ?? 0);

    let mtUnsupportedReason: string | undefined;
    if (requestedMode === "mt") {
      if (!adapter.supportsMultithreading || initRes.actualMode !== "mt") {
        mtUnsupportedReason =
          initRes.fallbackReason ??
          `Engine "${adapter.name}" or current runtime does not support multithreaded (MT) execution.`;
      }
    }

    loadedAdapters.set(engineId, {
      adapter,
      actualMode: initRes.actualMode,
      startupMs,
      mtUnsupportedReason,
    });
  }

  const results: BenchmarkResultRecord[] = [];

  for (const workload of workloads) {
    throwIfAborted(options.signal);

    // Track per-engine results for this workload so rotated trials accumulate cleanly
    const trialsByEngine = new Map<EngineId, BenchmarkTrialRecord[]>();
    const disclosedByEngine = new Map<EngineId, DisclosedEngineSettings>();
    const warmupByEngine = new Map<EngineId, number>();
    const batchDecisionByEngine = new Map<
      EngineId,
      { granularity: TimingGranularity; batchSize: number }
    >();
    const terminalResultByEngine = new Map<EngineId, BenchmarkResultRecord>();

    // Check capability & MT eligibility up front
    for (const engineId of selectedEngines) {
      const entry = loadedAdapters.get(engineId)!;
      const { adapter, actualMode, startupMs, mtUnsupportedReason } = entry;

      if (mtUnsupportedReason) {
        terminalResultByEngine.set(engineId, {
          workloadId: workload.id,
          workloadRevision: workload.revision,
          category: workload.category,
          engineId,
          engineName: adapter.name,
          engineVersion: adapter.version,
          actualMode: "mt",
          status: "unsupported",
          rank: null,
          rankingExclusionReason: mtUnsupportedReason,
          disclosedSettings: null,
          startupMs,
          warmupMs: 0,
          aggregate: null,
          trials: [],
        });
        completedCells++;
        continue;
      }

      const capCheck = adapter.supports(workload.requiredCapabilities);
      if (!capCheck.ok) {
        const reason = capCheck.unsupported
          .map((u) => `${u.capability}: ${u.reason}`)
          .join("; ");
        terminalResultByEngine.set(engineId, {
          workloadId: workload.id,
          workloadRevision: workload.revision,
          category: workload.category,
          engineId,
          engineName: adapter.name,
          engineVersion: adapter.version,
          actualMode,
          status: "unsupported",
          rank: null,
          rankingExclusionReason: `Unsupported capability (${reason})`,
          disclosedSettings: null,
          startupMs,
          warmupMs: 0,
          aggregate: null,
          trials: [],
        });
        completedCells++;
        continue;
      }
      trialsByEngine.set(engineId, []);
    }

    if (profile === "matched-accuracy") {
      // Sweep accuracy ladder per engine (in rotated engine order for trial 0)
      const ladderOrder = runOrder[0] ?? selectedEngines;
      for (let pos = 0; pos < ladderOrder.length; pos++) {
        const engineId = ladderOrder[pos];
        if (terminalResultByEngine.has(engineId)) continue;
        throwIfAborted(options.signal);

        const entry = loadedAdapters.get(engineId)!;
        const { adapter, actualMode, startupMs } = entry;
        const candidates = workload.accuracyLadder[engineId] ?? [];
        const ladderAttempts: LadderAttemptRecord[] = [];
        let bestWinner: {
          candidateId: string;
          config: AdapterWorldConfig;
          firstTrial: BenchmarkTrialRecord;
          disclosed: DisclosedEngineSettings;
          warmupMs: number;
        } | null = null;
        let lastDisclosed: DisclosedEngineSettings | null = null;
        let lastWarmupMs = 0;
        let lastTrial: BenchmarkTrialRecord | null = null;
        let validationFailedOut: SingleExecutionOutput | null = null;

        try {
          for (let ci = 0; ci < candidates.length; ci++) {
            throwIfAborted(options.signal);
            const cand = candidates[ci];
            options.onProgress?.({
              completedCells,
              totalCells,
              workloadId: workload.id,
              workloadTitle: workload.title,
              engineId,
              trialIndex: 0,
              totalTrials: trials,
              phase: "ladder",
              runOrderForTrial: ladderOrder,
            });
            await yieldMacrotask();

            const worldConfig = resolveWorldConfig(
              workload,
              "matched-accuracy",
              cand.config,
            );
            const execOut = executeSingleTrial({
              adapter,
              engineId,
              workload,
              profile: "matched-accuracy",
              worldConfig,
              seed,
              trialIndex: 0,
              runOrderPosition: pos,
              timerResolutionUs: environment.timerResolutionUs,
              warmupStepsOverride: options.warmupStepsOverride,
              steadyStepsOverride: options.steadyStepsOverride,
            });

            lastDisclosed = execOut.disclosedSettings;
            lastWarmupMs = execOut.warmupMs;

            if (execOut.validationFailed) {
              validationFailedOut = execOut;
              ladderAttempts.push({
                candidateId: cand.id,
                label: cand.label,
                passed: false,
                medianMs: null,
                failedInvariants: execOut.validationInvariants
                  .filter((i) => !i.passed)
                  .map((i) => i.id),
                disclosedSettings: execOut.disclosedSettings,
              });
              continue;
            }

            const tr = execOut.trial!;
            lastTrial = tr;
            ladderAttempts.push({
              candidateId: cand.id,
              label: cand.label,
              passed: tr.passed,
              medianMs: tr.medianMs,
              failedInvariants: tr.invariants
                .filter((i) => !i.passed)
                .map((i) => i.id),
              disclosedSettings: execOut.disclosedSettings,
            });

            if (
              tr.passed &&
              (!bestWinner || tr.medianMs < bestWinner.firstTrial.medianMs)
            ) {
              bestWinner = {
                candidateId: cand.id,
                config: worldConfig,
                firstTrial: tr,
                disclosed: execOut.disclosedSettings,
                warmupMs: execOut.warmupMs,
              };
            }
          }

          if (bestWinner) {
            const engineTrials: BenchmarkTrialRecord[] = [bestWinner.firstTrial];
            for (let t = 1; t < trials; t++) {
              throwIfAborted(options.signal);
              const tPos = runOrder[t].indexOf(engineId);
              options.onProgress?.({
                completedCells,
                totalCells,
                workloadId: workload.id,
                workloadTitle: workload.title,
                engineId,
                trialIndex: t,
                totalTrials: trials,
                phase: "timing",
                runOrderForTrial: runOrder[t],
              });
              await yieldMacrotask();
              const extra = executeSingleTrial({
                adapter,
                engineId,
                workload,
                profile: "matched-accuracy",
                worldConfig: bestWinner.config,
                seed,
                trialIndex: t,
                runOrderPosition: tPos >= 0 ? tPos : 0,
                timerResolutionUs: environment.timerResolutionUs,
                warmupStepsOverride: options.warmupStepsOverride,
                steadyStepsOverride: options.steadyStepsOverride,
                skipWarmup: true,
                precomputedBatch: {
                  granularity: bestWinner.firstTrial.timingGranularity,
                  batchSize: bestWinner.firstTrial.batchSize,
                },
              });
              if (extra.trial) engineTrials.push(extra.trial);
            }
            const agg = aggregateTrials(workload.id, engineTrials);
            const allPassed = engineTrials.every((tr) => tr.passed);
            terminalResultByEngine.set(engineId, {
              workloadId: workload.id,
              workloadRevision: workload.revision,
              category: workload.category,
              engineId,
              engineName: adapter.name,
              engineVersion: adapter.version,
              actualMode,
              status: allPassed ? "passed" : "failed-tolerance",
              rank: null,
              rankingExclusionReason: allPassed
                ? null
                : `Failed tolerance on repeat trial (${agg.invariants
                    .filter((i) => !i.passed)
                    .map((i) => i.id)
                    .join(", ")})`,
              disclosedSettings: bestWinner.disclosed,
              startupMs,
              warmupMs: bestWinner.warmupMs,
              aggregate: agg,
              trials: engineTrials,
              ladderAttempts,
              selectedCandidateId: bestWinner.candidateId,
            });
          } else if (!lastTrial && validationFailedOut) {
            terminalResultByEngine.set(engineId, {
              workloadId: workload.id,
              workloadRevision: workload.revision,
              category: workload.category,
              engineId,
              engineName: adapter.name,
              engineVersion: adapter.version,
              actualMode,
              status: "failed-validation",
              rank: null,
              rankingExclusionReason: `Initial state validation failed (${validationFailedOut.validationInvariants
                .filter((i) => !i.passed)
                .map((i) => i.label)
                .join(", ")})`,
              disclosedSettings: lastDisclosed,
              startupMs,
              warmupMs: lastWarmupMs,
              aggregate: null,
              trials: [],
              ladderAttempts,
            });
          } else {
            const failTrials = lastTrial ? [lastTrial] : [];
            const agg =
              failTrials.length > 0
                ? aggregateTrials(workload.id, failTrials)
                : null;
            const failedNames = (agg?.invariants ?? [])
              .filter((i) => !i.passed)
              .map((i) => i.label)
              .join(", ");
            terminalResultByEngine.set(engineId, {
              workloadId: workload.id,
              workloadRevision: workload.revision,
              category: workload.category,
              engineId,
              engineName: adapter.name,
              engineVersion: adapter.version,
              actualMode,
              status: "failed-tolerance",
              rank: null,
              rankingExclusionReason: `No accuracy ladder rung met tolerance (${failedNames || "tolerance missed"})`,
              disclosedSettings: lastDisclosed,
              startupMs,
              warmupMs: lastWarmupMs,
              aggregate: agg,
              trials: failTrials,
              ladderAttempts,
            });
          }
        } catch (err) {
          if (err instanceof UnsupportedCapabilityError) {
            terminalResultByEngine.set(engineId, {
              workloadId: workload.id,
              workloadRevision: workload.revision,
              category: workload.category,
              engineId,
              engineName: adapter.name,
              engineVersion: adapter.version,
              actualMode,
              status: "unsupported",
              rank: null,
              rankingExclusionReason: err.message,
              disclosedSettings: lastDisclosed,
              startupMs,
              warmupMs: lastWarmupMs,
              aggregate: null,
              trials: [],
              ladderAttempts,
            });
          } else if ((err as Error)?.name === "AbortError") {
            throw err;
          } else {
            terminalResultByEngine.set(engineId, {
              workloadId: workload.id,
              workloadRevision: workload.revision,
              category: workload.category,
              engineId,
              engineName: adapter.name,
              engineVersion: adapter.version,
              actualMode,
              status: "runtime-error",
              rank: null,
              rankingExclusionReason: `Runtime error: ${(err as Error).message}`,
              disclosedSettings: lastDisclosed,
              startupMs,
              warmupMs: lastWarmupMs,
              aggregate: null,
              trials: [],
              ladderAttempts,
              errorMessage: (err as Error).message,
            });
          }
        }
        completedCells++;
      }
    } else {
      // Standard Defaults or Matched Workload: execute rotated engine order across trials!
      const worldConfig = resolveWorldConfig(workload, profile);
      for (let t = 0; t < trials; t++) {
        const order = runOrder[t];
        for (let pos = 0; pos < order.length; pos++) {
          const engineId = order[pos];
          if (terminalResultByEngine.has(engineId)) continue;
          throwIfAborted(options.signal);

          const entry = loadedAdapters.get(engineId)!;
          const { adapter, actualMode, startupMs } = entry;

          options.onProgress?.({
            completedCells,
            totalCells,
            workloadId: workload.id,
            workloadTitle: workload.title,
            engineId,
            trialIndex: t,
            totalTrials: trials,
            phase: t === 0 ? "warmup" : "timing",
            runOrderForTrial: order,
          });
          await yieldMacrotask();

          try {
            const execOut = executeSingleTrial({
              adapter,
              engineId,
              workload,
              profile,
              worldConfig,
              seed,
              trialIndex: t,
              runOrderPosition: pos,
              timerResolutionUs: environment.timerResolutionUs,
              warmupStepsOverride: options.warmupStepsOverride,
              steadyStepsOverride: options.steadyStepsOverride,
              skipWarmup: t > 0,
              precomputedBatch: batchDecisionByEngine.get(engineId),
            });

            disclosedByEngine.set(engineId, execOut.disclosedSettings);
            if (t === 0) warmupByEngine.set(engineId, execOut.warmupMs);

            if (execOut.validationFailed) {
              const failedLabels = execOut.validationInvariants
                .filter((i) => !i.passed)
                .map((i) => `${i.label} (${i.expected})`)
                .join("; ");
              terminalResultByEngine.set(engineId, {
                workloadId: workload.id,
                workloadRevision: workload.revision,
                category: workload.category,
                engineId,
                engineName: adapter.name,
                engineVersion: adapter.version,
                actualMode,
                status: "failed-validation",
                rank: null,
                rankingExclusionReason: `Pre-timing validation failed: ${failedLabels}`,
                disclosedSettings: execOut.disclosedSettings,
                startupMs,
                warmupMs: warmupByEngine.get(engineId) ?? execOut.warmupMs,
                aggregate: null,
                trials: [],
              });
              completedCells++;
              continue;
            }

            const tr = execOut.trial!;
            if (!batchDecisionByEngine.has(engineId)) {
              batchDecisionByEngine.set(engineId, {
                granularity: tr.timingGranularity,
                batchSize: tr.batchSize,
              });
            }
            trialsByEngine.get(engineId)!.push(tr);
          } catch (err) {
            if (err instanceof UnsupportedCapabilityError) {
              terminalResultByEngine.set(engineId, {
                workloadId: workload.id,
                workloadRevision: workload.revision,
                category: workload.category,
                engineId,
                engineName: adapter.name,
                engineVersion: adapter.version,
                actualMode,
                status: "unsupported",
                rank: null,
                rankingExclusionReason: err.message,
                disclosedSettings: disclosedByEngine.get(engineId) ?? null,
                startupMs,
                warmupMs: warmupByEngine.get(engineId) ?? 0,
                aggregate: null,
                trials: [],
              });
              completedCells++;
            } else if ((err as Error)?.name === "AbortError") {
              throw err;
            } else {
              terminalResultByEngine.set(engineId, {
                workloadId: workload.id,
                workloadRevision: workload.revision,
                category: workload.category,
                engineId,
                engineName: adapter.name,
                engineVersion: adapter.version,
                actualMode,
                status: "runtime-error",
                rank: null,
                rankingExclusionReason: `Runtime error: ${(err as Error).message}`,
                disclosedSettings: disclosedByEngine.get(engineId) ?? null,
                startupMs,
                warmupMs: warmupByEngine.get(engineId) ?? 0,
                aggregate: null,
                trials: [],
                errorMessage: (err as Error).message,
              });
              completedCells++;
            }
          }
        }
      }

      // Finalize non-terminal engine records for this workload
      for (const engineId of selectedEngines) {
        if (terminalResultByEngine.has(engineId)) continue;
        const entry = loadedAdapters.get(engineId)!;
        const { adapter, actualMode, startupMs } = entry;
        const engineTrials = trialsByEngine.get(engineId) ?? [];
        const agg = aggregateTrials(workload.id, engineTrials);
        const allPassed = engineTrials.every((tr) => tr.passed);
        const failedLabels = agg.invariants
          .filter((i) => !i.passed)
          .map((i) => `${i.label} (obs=${Number(i.observed).toFixed(4)}, exp=${i.expected})`)
          .join("; ");

        terminalResultByEngine.set(engineId, {
          workloadId: workload.id,
          workloadRevision: workload.revision,
          category: workload.category,
          engineId,
          engineName: adapter.name,
          engineVersion: adapter.version,
          actualMode,
          status: allPassed ? "passed" : "failed-tolerance",
          rank: null,
          rankingExclusionReason: allPassed
            ? null
            : `Failed physical tolerance: ${failedLabels}`,
          disclosedSettings: disclosedByEngine.get(engineId) ?? null,
          startupMs,
          warmupMs: warmupByEngine.get(engineId) ?? 0,
          aggregate: agg,
          trials: engineTrials,
        });
        completedCells++;
      }
    }

    for (const engineId of selectedEngines) {
      const rec = terminalResultByEngine.get(engineId);
      if (rec) results.push(rec);
    }
  }

  assignRankings(results);

  options.onProgress?.({
    completedCells: totalCells,
    totalCells,
    workloadId: workloads[workloads.length - 1]?.id ?? "",
    workloadTitle: workloads[workloads.length - 1]?.title ?? "",
    engineId: selectedEngines[selectedEngines.length - 1] ?? "gearbox3d",
    trialIndex: trials - 1,
    totalTrials: trials,
    phase: "done",
    runOrderForTrial: runOrder[trials - 1] ?? selectedEngines,
  });

  const adaptersSummary = {} as BenchmarkSuiteReportV1["adapters"];
  for (const id of ENGINE_IDS) {
    const desc = ADAPTER_DESCRIPTORS[id];
    adaptersSummary[id] = {
      name: desc.name,
      version: desc.version,
      license: desc.license,
      packageName: desc.packageName,
      supportsMultithreading: desc.supportsMultithreading,
      capabilities: desc.capabilities,
      translation: desc.translation,
    };
  }

  return {
    schemaVersion: 1,
    kind: "gearbox3d-benchmark-report",
    createdAt: new Date().toISOString(),
    profile,
    requestedMode,
    seed,
    trials,
    runOrder,
    environment,
    build: BUILD_METADATA,
    adapters: adaptersSummary,
    workloads: workloads.map((w) => ({
      id: w.id,
      revision: w.revision,
      title: w.title,
      category: w.category,
      summary: w.summary,
      measureLabel: w.measureLabel,
      tolerances: w.tolerances,
      timingBoundaryDescription: w.timingBoundaryDescription,
    })),
    results,
  };
}
