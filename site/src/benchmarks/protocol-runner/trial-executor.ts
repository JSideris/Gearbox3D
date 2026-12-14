import type {
  AdapterWorld,
  AdapterWorldConfig,
  DisclosedEngineSettings,
  EngineId,
  PhysicsEngineAdapter,
} from "../../adapters/types.js";
import { createSeededRng } from "../../scenarios/prng.js";
import type { InvariantResult } from "../../scenarios/types.js";
import type {
  BenchmarkProfile,
  BenchmarkTrialRecord,
  BenchmarkWorkloadDefinition,
  TimingGranularity,
} from "../types.js";
import {
  computeStats,
  enrichWorkloadMeasurements,
  nowMs,
} from "./environment-and-stats.js";

export function resolveWorldConfig(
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

export interface SingleExecutionOutput {
  validationFailed: boolean;
  validationInvariants: InvariantResult[];
  disclosedSettings: DisclosedEngineSettings;
  trial: BenchmarkTrialRecord | null;
  warmupMs: number;
}

export interface ExecuteSingleTrialParams {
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
}

export function executeSingleTrial(
  params: ExecuteSingleTrialParams,
): SingleExecutionOutput {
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
