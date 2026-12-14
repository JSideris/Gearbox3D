import { BUILD_METADATA } from "virtual:build-metadata";
import {
  ADAPTER_DESCRIPTORS,
  ENGINE_IDS,
  loadAdapter,
} from "../adapters/registry.js";
import type {
  AdapterWorld,
  AdapterWorldConfig,
  EngineId,
  PhysicsEngineAdapter,
} from "../adapters/types.js";
import {
  detectBenchmarkEnvironment,
  nowMs,
} from "../benchmarks/protocol-runner/environment-and-stats.js";
import { executeSingleTrial } from "../benchmarks/protocol-runner/trial-executor.js";
import type {
  BenchmarkRunStatus,
  BenchmarkWorkloadDefinition,
  VisualBodyDescriptor,
  WorkloadState,
} from "../benchmarks/types.js";
import { getBenchmarkWorkload } from "../benchmarks/workloads/index.js";
import { checkAllAdapterBodiesFinite } from "../benchmarks/workloads/performance/ladder-and-checks.js";
import { loadIsolatedNodeEngine } from "../runner/engine-loader.js";
import { ScenarioRunner } from "../runner/scenario-runner.js";
import { createSeededRng } from "../scenarios/prng.js";
import { getScenario } from "../scenarios/registry.js";
import {
  assignAccuracyRanks,
  computeSustainableBudgets,
  markParetoFrontier,
  summarizeTrialValues,
} from "./budget-math.js";
import {
  ACCURACY_STUDY_DEFINITIONS,
  SCALING_STUDY_DEFINITIONS,
  type AccuracyStudyDefinition,
  type ScalingStudyDefinition,
} from "./definitions.js";
import type {
  AccuracyStudyBestPassing,
  AccuracyStudyPoint,
  AccuracyStudyResult,
  EngineBudgetSummary,
  KrbAblationCaseResult,
  KrbAblationStudyResult,
  ScalingStudyPoint,
  ScalingStudyResult,
  SimdParityCaseResult,
  SimdParityStudyResult,
  StudyDatasetV1,
  StudyRunOptions,
} from "./types.js";

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException("Study run aborted", "AbortError");
  }
}

function isNodeRuntime(): boolean {
  return typeof process !== "undefined" && Boolean(process.versions?.node);
}

function buildDynamicScalingWorkload(
  studyId: string,
  bodyCount: number,
  warmupSteps: number,
  steadySteps: number,
): BenchmarkWorkloadDefinition {
  const baseConfig: AdapterWorldConfig = {
    gravity: [0, -9.81, 0],
    dt: 1 / 60,
    velocityIterations: 6,
    positionIterations: 2,
    substeps: 1,
    allowSleeping: false,
    linearDamping: 0,
    angularDamping: 0,
  };

  if (studyId === "scaling-free-fall" || studyId === "scaling-memory-footprint") {
    return {
      id: `${studyId}-${bodyCount}`,
      revision: 1,
      title: `${studyId} (${bodyCount})`,
      category: "performance",
      summary: `Scaling test with ${bodyCount} separated bodies`,
      measureLabel: "ms/step",
      requiredCapabilities: ["rigid-body-3d"],
      dt: 1 / 60,
      defaultSeed: 1,
      warmupSteps,
      steadySteps,
      visualSteps: steadySteps,
      camera: {
        id: "overview",
        label: "Overview",
        projection: "perspective",
        position: [0, 30, 50],
        target: [0, 0, 0],
        fov: 45,
      },
      timingBoundaryDescription: "AdapterWorld.step() only",
      tolerances: [{ id: "finite-state", label: "All bodies finite", expected: "0 non-finite" }],
      matchedWorkloadConfig: baseConfig,
      accuracyLadder: { gearbox3d: [], rapier3d: [], jolt: [], "cannon-es": [] },
      setup(world): WorkloadState {
        const bodyIds: number[] = [];
        const dynamicBodyIds: number[] = [];
        const visuals: VisualBodyDescriptor[] = [];
        const side = Math.ceil(Math.cbrt(bodyCount));
        const spacing = 3.0;
        for (let i = 0; i < bodyCount; i++) {
          const id = i + 1;
          const ix = i % side;
          const iy = Math.floor(i / side) % side;
          const iz = Math.floor(i / (side * side));
          world.createBody({
            id,
            type: "dynamic",
            shape: "sphere",
            position: [
              (ix - side * 0.5) * spacing,
              20 + iy * spacing,
              (iz - side * 0.5) * spacing,
            ],
            radius: 0.4,
            mass: 1.0,
            canSleep: false,
            linearDamping: 0,
            angularDamping: 0,
          });
          bodyIds.push(id);
          dynamicBodyIds.push(id);
        }
        return { bodyIds, dynamicBodyIds, visuals, meta: {} };
      },
      validateInitialState(world, state) {
        return [checkAllAdapterBodiesFinite(world, state.bodyIds, 0)];
      },
      measure(world) {
        return { bodyCount: world.getBodyCount() };
      },
      evaluateFidelity(world, state, _m, step) {
        return [checkAllAdapterBodiesFinite(world, state.bodyIds, step)];
      },
    };
  }

  if (studyId === "scaling-dense-pile") {
    return {
      id: `${studyId}-${bodyCount}`,
      revision: 1,
      title: `Dense Pile (${bodyCount})`,
      category: "performance",
      summary: `Dense colliding pile of ${bodyCount} spheres`,
      measureLabel: "ms/step",
      requiredCapabilities: ["rigid-body-3d"],
      dt: 1 / 60,
      defaultSeed: 1,
      warmupSteps,
      steadySteps,
      visualSteps: steadySteps,
      camera: {
        id: "overview",
        label: "Overview",
        projection: "perspective",
        position: [14, 12, 16],
        target: [0, 3, 0],
        fov: 45,
      },
      timingBoundaryDescription: "AdapterWorld.step() only",
      tolerances: [{ id: "finite-state", label: "All bodies finite", expected: "0 non-finite" }],
      matchedWorkloadConfig: { ...baseConfig, velocityIterations: 8, positionIterations: 3 },
      accuracyLadder: { gearbox3d: [], rapier3d: [], jolt: [], "cannon-es": [] },
      setup(world, ctx): WorkloadState {
        const half = Math.max(4.5, Math.sqrt(bodyCount) * 0.42);
        const wallH = Math.max(8, Math.ceil(bodyCount / 25) * 1.2);
        const walls: Array<{ id: number; pos: [number, number, number]; size: [number, number, number] }> = [
          { id: 1, pos: [0, -0.5, 0], size: [half * 2 + 2, 1, half * 2 + 2] },
          { id: 2, pos: [-half - 0.5, wallH * 0.5, 0], size: [1, wallH, half * 2 + 2] },
          { id: 3, pos: [half + 0.5, wallH * 0.5, 0], size: [1, wallH, half * 2 + 2] },
          { id: 4, pos: [0, wallH * 0.5, -half - 0.5], size: [half * 2 + 2, wallH, 1] },
          { id: 5, pos: [0, wallH * 0.5, half + 0.5], size: [half * 2 + 2, wallH, 1] },
        ];
        const bodyIds: number[] = [];
        const dynamicBodyIds: number[] = [];
        for (const w of walls) {
          world.createBody({
            id: w.id,
            type: "fixed",
            shape: "box",
            position: w.pos,
            size: w.size,
            friction: 0.4,
            restitution: 0.1,
          });
          bodyIds.push(w.id);
        }
        const cols = Math.max(4, Math.floor((half * 1.8) / 0.95));
        const perLayer = cols * cols;
        for (let i = 0; i < bodyCount; i++) {
          const id = 100 + i;
          const layer = Math.floor(i / perLayer);
          const rem = i % perLayer;
          const r = Math.floor(rem / cols);
          const c = rem % cols;
          const x = (c - (cols - 1) * 0.5) * 0.95 + (ctx.rng.next() - 0.5) * 0.08;
          const z = (r - (cols - 1) * 0.5) * 0.95 + (ctx.rng.next() - 0.5) * 0.08;
          const y = 0.6 + layer * 0.95;
          world.createBody({
            id,
            type: "dynamic",
            shape: "sphere",
            position: [x, y, z],
            radius: 0.42,
            mass: 1.0,
            friction: 0.4,
            restitution: 0.1,
            canSleep: false,
            linearDamping: 0,
            angularDamping: 0,
          });
          bodyIds.push(id);
          dynamicBodyIds.push(id);
        }
        return { bodyIds, dynamicBodyIds, visuals: [], meta: {} };
      },
      validateInitialState(world, state) {
        return [checkAllAdapterBodiesFinite(world, state.bodyIds, 0)];
      },
      measure(world, state) {
        let escaped = 0;
        for (const id of state.dynamicBodyIds) {
          const p = world.getBodyPose(id);
          if (p && p.y < -2.0) escaped++;
        }
        return { escapedBodies: escaped, bodyCount: state.dynamicBodyIds.length };
      },
      evaluateFidelity(world, state, m, step) {
        return [
          checkAllAdapterBodiesFinite(world, state.bodyIds, step),
          {
            id: "contained",
            label: "Spheres above floor",
            passed: (m.escapedBodies ?? 999) <= Math.ceil(bodyCount * 0.05),
            step,
            observed: m.escapedBodies ?? 999,
            expected: `<= ${Math.ceil(bodyCount * 0.05)}`,
          },
        ];
      },
    };
  }

  // scaling-independent-islands: N/4 independent 4-box stacks
  const stacks = Math.max(1, Math.round(bodyCount / 4));
  const actualDynamic = stacks * 4;
  return {
    id: `${studyId}-${actualDynamic}`,
    revision: 1,
    title: `Independent Islands (${actualDynamic})`,
    category: "performance",
    summary: `${stacks} independent 4-box stacks (${actualDynamic} dynamic boxes)`,
    measureLabel: "ms/step",
    requiredCapabilities: ["rigid-body-3d"],
    dt: 1 / 60,
    defaultSeed: 1,
    warmupSteps,
    steadySteps,
    visualSteps: steadySteps,
    camera: {
      id: "overview",
      label: "Overview",
      projection: "perspective",
      position: [20, 16, 24],
      target: [0, 2, 0],
      fov: 45,
    },
    timingBoundaryDescription: "AdapterWorld.step() only",
    tolerances: [{ id: "finite-state", label: "All bodies finite", expected: "0 non-finite" }],
    matchedWorkloadConfig: { ...baseConfig, velocityIterations: 8, positionIterations: 3 },
    accuracyLadder: { gearbox3d: [], rapier3d: [], jolt: [], "cannon-es": [] },
    setup(world): WorkloadState {
      world.createBody({
        id: 1,
        type: "fixed",
        shape: "plane",
        position: [0, 0, 0],
        normal: [0, 1, 0],
        friction: 0.7,
        restitution: 0,
      });
      const bodyIds = [1];
      const dynamicBodyIds: number[] = [];
      const topIds: number[] = [];
      const gridCols = Math.ceil(Math.sqrt(stacks));
      let nextId = 10;
      for (let s = 0; s < stacks; s++) {
        const gx = (s % gridCols) - (gridCols - 1) * 0.5;
        const gz = Math.floor(s / gridCols) - (gridCols - 1) * 0.5;
        const x = gx * 3.5;
        const z = gz * 3.5;
        for (let k = 0; k < 4; k++) {
          const id = nextId++;
          world.createBody({
            id,
            type: "dynamic",
            shape: "box",
            position: [x, 0.5 + k * 1.0, z],
            size: [1, 1, 1],
            mass: 1.0,
            friction: 0.7,
            restitution: 0,
            canSleep: false,
            linearDamping: 0,
            angularDamping: 0,
          });
          bodyIds.push(id);
          dynamicBodyIds.push(id);
          if (k === 3) topIds.push(id);
        }
      }
      return { bodyIds, dynamicBodyIds, visuals: [], meta: { topIds } };
    },
    validateInitialState(world, state) {
      return [checkAllAdapterBodiesFinite(world, state.bodyIds, 0)];
    },
    measure(world, state) {
      const topIds = state.meta.topIds as number[];
      let upright = 0;
      for (const id of topIds) {
        const p = world.getBodyPose(id);
        if (p && p.y > 2.8) upright++;
      }
      return { uprightTops: upright, totalStacks: topIds.length };
    },
    evaluateFidelity(world, state, m, step) {
      const minExpected = Math.floor(stacks * 0.9);
      return [
        checkAllAdapterBodiesFinite(world, state.bodyIds, step),
        {
          id: "upright-tops",
          label: "Stacks upright",
          passed: (m.uprightTops ?? 0) >= minExpected,
          step,
          observed: m.uprightTops ?? 0,
          expected: `>= ${minExpected} / ${stacks}`,
        },
      ];
    },
  };
}

async function runAccuracyStudy(
  def: AccuracyStudyDefinition,
  engines: EngineId[],
  adapters: Map<EngineId, PhysicsEngineAdapter>,
  trials: number,
  seed: number,
  quick: boolean,
  timerResolutionUs: number,
  signal?: AbortSignal,
  onUnit?: (detail: string) => void,
): Promise<AccuracyStudyResult> {
  const workload = getBenchmarkWorkload(def.workloadId);
  if (!workload) {
    throw new Error(`Accuracy study "${def.id}" references unknown workload "${def.workloadId}".`);
  }

  const points: AccuracyStudyPoint[] = [];

  for (const engineId of engines) {
    throwIfAborted(signal);
    const adapter = adapters.get(engineId)!;
    const allRungs = def.rungsByEngine[engineId] ?? [];
    const rungs = quick
      ? [allRungs[0], ...allRungs.slice(-Math.max(1, def.quickRungLimit - 1))].filter(
          (r, idx, arr) => r && arr.findIndex((x) => x.id === r.id) === idx,
        )
      : allRungs;

    const capCheck = adapter.supports(workload.requiredCapabilities);
    if (!capCheck.ok) {
      const reason = capCheck.unsupported
        .map((u) => `${u.capability}: ${u.reason}`)
        .join("; ");
      for (const rung of rungs) {
        points.push({
          studyId: def.id,
          engineId,
          engineName: adapter.name,
          rungId: rung.id,
          rungLabel: rung.label,
          status: "unsupported",
          passed: false,
          rank: null,
          rankingExclusionReason: reason,
          onParetoFrontier: false,
          medianMs: NaN,
          p95Ms: NaN,
          p99Ms: NaN,
          cvPct: 0,
          primaryError: NaN,
          measurements: {},
          failedInvariants: [reason],
          disclosedSettings: null,
        });
        onUnit?.(`${def.id} · ${engineId} · ${rung.id} (unsupported)`);
      }
      continue;
    }

    for (const rung of rungs) {
      throwIfAborted(signal);
      const trialMedians: number[] = [];
      const trialP95s: number[] = [];
      const trialP99s: number[] = [];
      let lastMeasurements: Record<string, number> = {};
      let lastFailed: string[] = [];
      let lastDisclosed = null;
      let status: BenchmarkRunStatus = "passed";
      let exclusionReason: string | null = null;

      try {
        const worldConfig: AdapterWorldConfig = {
          ...workload.matchedWorkloadConfig,
          ...rung.config,
          dt: workload.dt,
          useEngineDefaults: false,
        };
        for (let t = 0; t < trials; t++) {
          const out = executeSingleTrial({
            adapter,
            engineId,
            workload,
            profile: "matched-workload",
            worldConfig,
            seed,
            trialIndex: t,
            runOrderPosition: 0,
            timerResolutionUs,
            warmupStepsOverride: quick ? 4 : 8,
            steadyStepsOverride: quick
              ? Math.min(workload.steadySteps, 90)
              : workload.steadySteps,
            skipWarmup: t > 0,
          });
          lastDisclosed = out.disclosedSettings;
          if (out.validationFailed || !out.trial) {
            status = "failed-validation";
            lastFailed = out.validationInvariants
              .filter((inv) => !inv.passed)
              .map((inv) => inv.id);
            exclusionReason = `Validation failed (${lastFailed.join(", ")})`;
            break;
          }
          trialMedians.push(out.trial.medianMs);
          trialP95s.push(out.trial.p95Ms);
          trialP99s.push(out.trial.p99Ms);
          lastMeasurements = out.trial.measurements;
          const failed = out.trial.invariants
            .filter((inv) => !inv.passed)
            .map((inv) => `${inv.id}:${inv.observed.toFixed(4)}`);
          if (!out.trial.passed) {
            status = "failed-tolerance";
            lastFailed = failed;
            exclusionReason = `Tolerance failed (${failed.join(", ")})`;
          }
        }
      } catch (err) {
        status = "runtime-error";
        exclusionReason = (err as Error).message;
        lastFailed = [exclusionReason];
      }

      const summary = summarizeTrialValues(trialMedians);
      const p95Summary = summarizeTrialValues(trialP95s);
      const p99Summary = summarizeTrialValues(trialP99s);
      const primaryError = Number.isFinite(lastMeasurements[def.primaryErrorKey])
        ? lastMeasurements[def.primaryErrorKey]
        : Infinity;
      const secondaryError =
        def.secondaryErrorKey &&
        Number.isFinite(lastMeasurements[def.secondaryErrorKey])
          ? lastMeasurements[def.secondaryErrorKey]
          : undefined;
      const passed = status === "passed";

      points.push({
        studyId: def.id,
        engineId,
        engineName: adapter.name,
        rungId: rung.id,
        rungLabel: rung.label,
        status,
        passed,
        rank: null,
        rankingExclusionReason: passed ? null : exclusionReason,
        onParetoFrontier: false,
        medianMs: summary.medianMs,
        p95Ms: p95Summary.medianMs,
        p99Ms: p99Summary.medianMs,
        cvPct: summary.cvPct,
        primaryError,
        secondaryError,
        measurements: lastMeasurements,
        failedInvariants: lastFailed,
        disclosedSettings: lastDisclosed,
      });
      onUnit?.(`${def.id} · ${engineId} · ${rung.id}`);
    }
  }

  markParetoFrontier(points);
  assignAccuracyRanks(points);

  const bestPassingByEngine: Partial<Record<EngineId, AccuracyStudyBestPassing>> =
    {};
  for (const engineId of engines) {
    const passing = points
      .filter((p) => p.engineId === engineId && p.passed)
      .sort((a, b) => a.medianMs - b.medianMs);
    if (passing.length > 0) {
      const best = passing[0];
      bestPassingByEngine[engineId] = {
        rungId: best.rungId,
        rungLabel: best.rungLabel,
        medianMs: best.medianMs,
        primaryError: best.primaryError,
        secondaryError: best.secondaryError,
      };
    }
  }

  return {
    id: def.id,
    title: def.title,
    summary: def.summary,
    workloadId: def.workloadId,
    primaryErrorKey: def.primaryErrorKey,
    primaryErrorLabel: def.primaryErrorLabel,
    primaryErrorUnit: def.primaryErrorUnit,
    primaryTolerance: def.primaryTolerance,
    secondaryErrorKey: def.secondaryErrorKey,
    secondaryErrorLabel: def.secondaryErrorLabel,
    secondaryErrorUnit: def.secondaryErrorUnit,
    runnableHref: def.runnableHref,
    methodologyAnchor: def.methodologyAnchor,
    points,
    bestPassingByEngine,
  };
}

async function runScalingStudy(
  def: ScalingStudyDefinition,
  engines: EngineId[],
  adapters: Map<EngineId, PhysicsEngineAdapter>,
  trials: number,
  seed: number,
  quick: boolean,
  timerResolutionUs: number,
  signal?: AbortSignal,
  onUnit?: (detail: string) => void,
): Promise<ScalingStudyResult> {
  const counts = quick ? [...def.quickBodyCounts] : [...def.bodyCounts];
  const steadySteps = quick ? def.quickSteadySteps : def.steadySteps;
  const warmupSteps = quick ? Math.min(3, def.warmupSteps) : def.warmupSteps;
  const points: ScalingStudyPoint[] = [];

  for (const engineId of engines) {
    throwIfAborted(signal);
    const adapter = adapters.get(engineId)!;
    for (const bodyCount of counts) {
      throwIfAborted(signal);
      const workload = buildDynamicScalingWorkload(
        def.id,
        bodyCount,
        warmupSteps,
        steadySteps,
      );
      const trialMedians: number[] = [];
      const trialP95s: number[] = [];
      const trialP99s: number[] = [];
      let memoryBytes = 0;
      let lastMeasurements: Record<string, number> = {};
      let lastFailed: string[] = [];
      let lastDisclosed = null;
      let status: BenchmarkRunStatus = "passed";

      try {
        for (let t = 0; t < trials; t++) {
          const out = executeSingleTrial({
            adapter,
            engineId,
            workload,
            profile: "matched-workload",
            worldConfig: workload.matchedWorkloadConfig,
            seed,
            trialIndex: t,
            runOrderPosition: 0,
            timerResolutionUs,
            skipWarmup: t > 0,
          });
          lastDisclosed = out.disclosedSettings;
          if (out.validationFailed || !out.trial) {
            status = "failed-validation";
            lastFailed = out.validationInvariants
              .filter((inv) => !inv.passed)
              .map((inv) => inv.id);
            break;
          }
          trialMedians.push(out.trial.medianMs);
          trialP95s.push(out.trial.p95Ms);
          trialP99s.push(out.trial.p99Ms);
          memoryBytes = Math.max(memoryBytes, out.trial.memoryBytes);
          lastMeasurements = out.trial.measurements;
          if (!out.trial.passed) {
            status = "failed-tolerance";
            lastFailed = out.trial.invariants
              .filter((inv) => !inv.passed)
              .map((inv) => inv.id);
          }
        }
      } catch (err) {
        status = "runtime-error";
        lastFailed = [(err as Error).message];
      }

      const summary = summarizeTrialValues(trialMedians);
      const p95Summary = summarizeTrialValues(trialP95s);
      const p99Summary = summarizeTrialValues(trialP99s);
      points.push({
        studyId: def.id,
        engineId,
        engineName: adapter.name,
        bodyCount,
        status,
        passed: status === "passed",
        medianMs: summary.medianMs,
        p95Ms: p95Summary.medianMs,
        p99Ms: p99Summary.medianMs,
        cvPct: summary.cvPct,
        memoryBytes,
        bytesPerBody: bodyCount > 0 ? memoryBytes / bodyCount : 0,
        measurements: lastMeasurements,
        failedInvariants: lastFailed,
        disclosedSettings: lastDisclosed,
      });
      onUnit?.(`${def.id} · ${engineId} · N=${bodyCount}`);
    }
  }

  const budgetsByEngine: Partial<Record<EngineId, EngineBudgetSummary>> = {};
  for (const engineId of engines) {
    const enginePoints = points.filter((p) => p.engineId === engineId);
    const [b2, b4, b8] = computeSustainableBudgets(enginePoints, [2, 4, 8]);
    const passing = enginePoints.filter((p) => p.status === "passed");
    const maxPass = passing.length > 0 ? passing[passing.length - 1] : null;
    const meanBytesPerBody =
      passing.length > 0
        ? passing.reduce((acc, p) => acc + p.bytesPerBody, 0) / passing.length
        : 0;
    budgetsByEngine[engineId] = {
      budget2ms: b2,
      budget4ms: b4,
      budget8ms: b8,
      maxTestedPassingBodies: maxPass?.bodyCount ?? 0,
      maxTestedPassingMedianMs: maxPass?.medianMs ?? null,
      maxTestedMemoryBytes: maxPass?.memoryBytes ?? 0,
      meanBytesPerBody,
    };
  }

  return {
    id: def.id,
    title: def.title,
    summary: def.summary,
    bodyCounts: counts,
    budgetsMs: [...def.budgetsMs],
    runnableHref: def.runnableHref,
    methodologyAnchor: def.methodologyAnchor,
    points,
    budgetsByEngine,
  };
}

async function runSimdParityStudy(
  trials: number,
  seed: number,
  quick: boolean,
  signal?: AbortSignal,
  onUnit?: (detail: string) => void,
): Promise<SimdParityStudyResult> {
  const baseResult: SimdParityStudyResult = {
    id: "simd-parity",
    title: "SIMD128 vs. Scalar Parity & Speedup",
    summary:
      "Compares Gearbox3D Highway SIMD128 ST WASM against the diagnostic HWY_EMU128 scalar ST WASM build across separated free-fall, 7-box stack, and dense sphere pile.",
    available: false,
    wasmSimdSha256: BUILD_METADATA.wasmStSha256,
    wasmScalarSha256: BUILD_METADATA.wasmScalarSha256,
    runnableHref: "compare/?mode=simd-vs-scalar&scene=seven-box-stack",
    methodologyAnchor: "docs/?doc=benchmark-methodology",
    cases: [],
    casesById: {},
  };

  if (!isNodeRuntime()) {
    return {
      ...baseResult,
      unavailableReason:
        "Dual isolated SIMD vs. Scalar WASM execution runs in headless Node CLI (npm run studies:site) or on the Compare page.",
    };
  }

  let simdLoaded: Awaited<ReturnType<typeof loadIsolatedNodeEngine>>;
  let scalarLoaded: Awaited<ReturnType<typeof loadIsolatedNodeEngine>>;
  try {
    simdLoaded = await loadIsolatedNodeEngine({ variant: "simd-st" });
    scalarLoaded = await loadIsolatedNodeEngine({ variant: "scalar-st" });
  } catch (err) {
    return {
      ...baseResult,
      unavailableReason: (err as Error).message,
    };
  }

  const casesSpec: Array<{
    caseId: string;
    title: string;
    kind: "free-fall" | "stack" | "dense-pile";
    bodyCount: number;
    steps: number;
  }> = [
    {
      caseId: "separated-free-fall",
      title: "Separated Free-Fall (2,000 Spheres)",
      kind: "free-fall",
      bodyCount: quick ? 500 : 2000,
      steps: quick ? 20 : 60,
    },
    {
      caseId: "seven-box-stack",
      title: "Seven-Box Stack (300 Steps)",
      kind: "stack",
      bodyCount: 7,
      steps: quick ? 120 : 300,
    },
    {
      caseId: "dense-sphere-pile",
      title: "Dense Sphere Pile (300 Spheres)",
      kind: "dense-pile",
      bodyCount: quick ? 80 : 300,
      steps: quick ? 20 : 60,
    },
  ];

  const cases: SimdParityCaseResult[] = [];

  for (const spec of casesSpec) {
    throwIfAborted(signal);
    const runVariant = (
      engine: typeof simdLoaded.engine,
    ): { medianMs: number; finalPositions: Array<[number, number, number]> } => {
      const trialMedians: number[] = [];
      let lastPositions: Array<[number, number, number]> = [];

      for (let t = 0; t < trials; t++) {
        if (spec.kind === "stack") {
          const scenario = getScenario("seven-box-stack")!;
          const runner = new ScenarioRunner(engine, scenario, {
            presetId: "reference",
            seed,
          });
          try {
            runner.init();
            const stepTimes: number[] = [];
            for (let s = 0; s < spec.steps; s++) {
              const t0 = nowMs();
              runner.stepOnce();
              stepTimes.push(Math.max(0, nowMs() - t0));
            }
            trialMedians.push(summarizeTrialValues(stepTimes).medianMs);
            lastPositions = runner
              .getBodyStates()
              .map((b) => [b.x, b.y, b.z] as [number, number, number]);
          } finally {
            runner.dispose();
          }
        } else {
          const world = engine.createWorld();
          try {
            world.setGravity(0, -9.81, 0);
            world.setTimeStep(1 / 60);
            world.setVelocityIterations(6);
            world.setPositionIterations(2);
            const dynIds: number[] = [];

            if (spec.kind === "free-fall") {
              const side = Math.ceil(Math.cbrt(spec.bodyCount));
              for (let i = 0; i < spec.bodyCount; i++) {
                const id = i + 1;
                const ix = i % side;
                const iy = Math.floor(i / side) % side;
                const iz = Math.floor(i / (side * side));
                world.createBody({
                  id,
                  type: engine.bodyTypes.DYNAMIC_OBJECT,
                  shape: engine.shapes.SPHERE,
                  x: (ix - side * 0.5) * 3.0,
                  y: 20 + iy * 3.0,
                  z: (iz - side * 0.5) * 3.0,
                  radius: 0.4,
                  mass: 1.0,
                  canSleep: false,
                });
                dynIds.push(id);
              }
            } else {
              // dense-pile in static bin
              const half = 6.0;
              world.createBody({ id: 1, type: engine.bodyTypes.FIXED_OBJECT, shape: engine.shapes.BOX, x: 0, y: -0.5, z: 0, width: half * 2 + 2, height: 1, depth: half * 2 + 2 });
              world.createBody({ id: 2, type: engine.bodyTypes.FIXED_OBJECT, shape: engine.shapes.BOX, x: -half - 0.5, y: 6, z: 0, width: 1, height: 12, depth: half * 2 + 2 });
              world.createBody({ id: 3, type: engine.bodyTypes.FIXED_OBJECT, shape: engine.shapes.BOX, x: half + 0.5, y: 6, z: 0, width: 1, height: 12, depth: half * 2 + 2 });
              world.createBody({ id: 4, type: engine.bodyTypes.FIXED_OBJECT, shape: engine.shapes.BOX, x: 0, y: 6, z: -half - 0.5, width: half * 2 + 2, height: 12, depth: 1 });
              world.createBody({ id: 5, type: engine.bodyTypes.FIXED_OBJECT, shape: engine.shapes.BOX, x: 0, y: 6, z: half + 0.5, width: half * 2 + 2, height: 12, depth: 1 });
              const cols = 8;
              const perLayer = cols * cols;
              for (let i = 0; i < spec.bodyCount; i++) {
                const id = 100 + i;
                const layer = Math.floor(i / perLayer);
                const rem = i % perLayer;
                const r = Math.floor(rem / cols);
                const c = rem % cols;
                world.createBody({
                  id,
                  type: engine.bodyTypes.DYNAMIC_OBJECT,
                  shape: engine.shapes.SPHERE,
                  x: (c - 3.5) * 1.1,
                  y: 0.8 + layer * 1.0,
                  z: (r - 3.5) * 1.1,
                  radius: 0.42,
                  mass: 1.0,
                  canSleep: false,
                });
                dynIds.push(id);
              }
            }

            // Short warmup
            for (let w = 0; w < 4; w++) world.step();

            const stepTimes: number[] = [];
            for (let s = 0; s < spec.steps; s++) {
              const t0 = nowMs();
              world.step();
              stepTimes.push(Math.max(0, nowMs() - t0));
            }
            trialMedians.push(summarizeTrialValues(stepTimes).medianMs);
            lastPositions = dynIds.map((id) => {
              const b = world.getBodyById(id);
              return b ? [b.x, b.y, b.z] : [0, 0, 0];
            });
          } finally {
            world.destroy();
          }
        }
      }

      return {
        medianMs: summarizeTrialValues(trialMedians).medianMs,
        finalPositions: lastPositions,
      };
    };

    const simdOut = runVariant(simdLoaded.engine);
    const scalarOut = runVariant(scalarLoaded.engine);

    let maxPosDiff = 0;
    const count = Math.min(
      simdOut.finalPositions.length,
      scalarOut.finalPositions.length,
    );
    for (let i = 0; i < count; i++) {
      const a = simdOut.finalPositions[i];
      const b = scalarOut.finalPositions[i];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      if (d > maxPosDiff) maxPosDiff = d;
    }

    const speedupRatio =
      simdOut.medianMs > 1e-9 ? scalarOut.medianMs / simdOut.medianMs : 1.0;

    cases.push({
      caseId: spec.caseId,
      title: spec.title,
      bodyCount: spec.bodyCount,
      steps: spec.steps,
      simdMedianMs: simdOut.medianMs,
      scalarMedianMs: scalarOut.medianMs,
      speedupRatio,
      maxPositionDiffM: maxPosDiff,
      passed: Number.isFinite(maxPosDiff) && maxPosDiff <= 1e-2,
    });
    onUnit?.(`simd-parity · ${spec.caseId}`);
  }

  const casesById: Record<string, SimdParityCaseResult> = {};
  for (const c of cases) casesById[c.caseId] = c;

  return {
    ...baseResult,
    available: true,
    wasmSimdSha256: simdLoaded.buildHash,
    wasmScalarSha256: scalarLoaded.buildHash,
    cases,
    casesById,
  };
}

async function runKrbAblationStudy(
  adapters: Map<EngineId, PhysicsEngineAdapter>,
  trials: number,
  seed: number,
  quick: boolean,
  timerResolutionUs: number,
  signal?: AbortSignal,
  onUnit?: (detail: string) => void,
): Promise<KrbAblationStudyResult> {
  const gbAdapter = adapters.get("gearbox3d") ?? (await loadAdapter("gearbox3d"));
  await gbAdapter.init({ mode: "st" });

  const workloadPairs: Array<{
    caseId: string;
    scenarioId: string;
    workloadId: string;
    title: string;
    steps: number;
  }> = [
    {
      caseId: "spinning-oblique-bounce",
      scenarioId: "spinning-oblique-bounce",
      workloadId: "spinning-box-impact",
      title: "Spinning Oblique Box Impact (450 Steps)",
      steps: quick ? 180 : 450,
    },
    {
      caseId: "elastic-head-on-spheres",
      scenarioId: "elastic-head-on-spheres",
      workloadId: "elastic-sphere-bounce",
      title: "Elastic Sphere Impact Conservation (240 Steps)",
      steps: quick ? 120 : 240,
    },
  ];

  const cases: KrbAblationCaseResult[] = [];

  for (const pair of workloadPairs) {
    throwIfAborted(signal);
    const workload = getBenchmarkWorkload(pair.workloadId)!;

    const measureMode = (hasKrb: boolean) => {
      const medians: number[] = [];
      let peakRatio = 1;
      let minRatio = 1;
      let peakGainPct = 0;
      let passed = true;

      for (let t = 0; t < trials; t++) {
        const out = executeSingleTrial({
          adapter: gbAdapter,
          engineId: "gearbox3d",
          workload,
          profile: "matched-workload",
          worldConfig: {
            ...workload.matchedWorkloadConfig,
            hasKrb,
            velocityIterations: 8,
            positionIterations: 3,
            substeps: 1,
          },
          seed,
          trialIndex: t,
          runOrderPosition: 0,
          timerResolutionUs,
          warmupStepsOverride: quick ? 4 : 10,
          steadyStepsOverride: pair.steps,
          skipWarmup: t > 0,
        });
        if (out.trial) {
          medians.push(out.trial.medianMs);
          const m = out.trial.measurements;
          if (Number.isFinite(m.peakEnergyRatio)) {
            peakRatio = m.peakEnergyRatio;
            minRatio = m.minEnergyRatio ?? 1;
            peakGainPct = m.peakEnergyGainPct ?? Math.max(0, (peakRatio - 1) * 100);
          } else if (Number.isFinite(m.maxEnergyGainPct)) {
            peakGainPct = m.maxEnergyGainPct;
            peakRatio = 1 + peakGainPct / 100;
            minRatio = Math.max(0, 1 - (m.maxEnergyDriftPct ?? 0) / 100);
          }
          if (!out.trial.passed) passed = false;
        }
      }

      // Find exact first step where energy ratio exceeds 1.03 for KRB-off diagnostic
      let firstFailStep: number | null = null;
      if (!hasKrb) {
        const diagWorld: AdapterWorld = gbAdapter.createWorld({
          ...workload.matchedWorkloadConfig,
          hasKrb: false,
          velocityIterations: 8,
          positionIterations: 3,
          substeps: 1,
        });
        try {
          const st = workload.setup(diagWorld, {
            seed,
            rng: createSeededRng(seed),
            dt: workload.dt,
            profile: "matched-workload",
            engineId: "gearbox3d",
          });
          for (let s = 1; s <= pair.steps; s++) {
            diagWorld.step();
            workload.sampleStep?.(diagWorld, st, s);
            const cur = workload.measure(diagWorld, st, s);
            const ratio =
              cur.peakEnergyRatio ?? 1 + (cur.maxEnergyGainPct ?? 0) / 100;
            if (ratio > 1.03) {
              firstFailStep = s;
              break;
            }
          }
        } finally {
          diagWorld.destroy();
        }
      }

      return {
        medianMs: summarizeTrialValues(medians).medianMs,
        peakRatio,
        minRatio,
        peakGainPct,
        passed,
        firstFailStep,
      };
    };

    const on = measureMode(true);
    const off = measureMode(false);
    const overheadPct =
      off.medianMs > 1e-9 ? ((on.medianMs - off.medianMs) / off.medianMs) * 100 : 0;

    cases.push({
      caseId: pair.caseId,
      scenarioId: pair.scenarioId,
      title: pair.title,
      steps: pair.steps,
      krbOnPeakEnergyRatio: on.peakRatio,
      krbOffPeakEnergyRatio: off.peakRatio,
      krbOnMinEnergyRatio: on.minRatio,
      krbOffMinEnergyRatio: off.minRatio,
      krbOnPeakGainPct: on.peakGainPct,
      krbOffPeakGainPct: off.peakGainPct,
      krbOnMedianMs: on.medianMs,
      krbOffMedianMs: off.medianMs,
      krbOverheadPct: overheadPct,
      krbOnPassed: on.passed,
      krbOffPassed: off.passed,
      krbOffFirstFailStep: off.firstFailStep,
    });
    onUnit?.(`krb-ablation · ${pair.caseId}`);
  }

  const casesById: Record<string, KrbAblationCaseResult> = {};
  for (const c of cases) casesById[c.caseId] = c;

  return {
    id: "krb-ablation",
    title: "Same-Binary 3D KRB Ablation Study",
    summary:
      "Runs the identical compiled ST WASM binary with hasKrb=true vs hasKrb=false to measure phantom energy gain prevention and runtime cost.",
    sameBinaryVerified: true,
    wasmSha256: BUILD_METADATA.wasmStSha256,
    runnableHref: "compare/?mode=krb-ablation&scene=spinning-oblique-bounce",
    methodologyAnchor: "docs/?doc=benchmark-methodology",
    cases,
    casesById,
  };
}

export async function runStudies(
  options: StudyRunOptions = {},
): Promise<StudyDatasetV1> {
  const quick = Boolean(options.quick);
  const trials = Math.max(1, Math.trunc(options.trials ?? (quick ? 1 : 3)));
  const seed = Math.max(0, Math.trunc(options.seed ?? 1));
  const engines: EngineId[] =
    options.engines && options.engines.length > 0
      ? [...options.engines]
      : [...ENGINE_IDS];

  const requestedSet =
    options.studyIds && options.studyIds.length > 0
      ? new Set(options.studyIds)
      : null;
  const want = (id: string, group: "accuracy" | "scaling" | "simd" | "krb"): boolean => {
    if (!requestedSet) return true;
    return requestedSet.has("all") || requestedSet.has(group) || requestedSet.has(id);
  };

  const selectedAccuracy = ACCURACY_STUDY_DEFINITIONS.filter((d) =>
    want(d.id, "accuracy"),
  );
  const selectedScaling = SCALING_STUDY_DEFINITIONS.filter((d) =>
    want(d.id, "scaling"),
  );
  const runSimd = want("simd-parity", "simd");
  const runKrb = want("krb-ablation", "krb");

  const environment = detectBenchmarkEnvironment();

  // Initialize needed adapters
  const adapters = new Map<EngineId, PhysicsEngineAdapter>();
  const neededEngines = new Set<EngineId>();
  if (selectedAccuracy.length > 0 || selectedScaling.length > 0) {
    for (const e of engines) neededEngines.add(e);
  }
  if (runKrb) neededEngines.add("gearbox3d");

  for (const eid of neededEngines) {
    throwIfAborted(options.signal);
    const adapter = await loadAdapter(eid);
    await adapter.init({ mode: "st" });
    adapters.set(eid, adapter);
  }

  let totalUnits = 0;
  for (const a of selectedAccuracy) {
    for (const eid of engines) {
      totalUnits += quick
        ? Math.min(a.quickRungLimit, a.rungsByEngine[eid].length)
        : a.rungsByEngine[eid].length;
    }
  }
  for (const s of selectedScaling) {
    totalUnits +=
      engines.length * (quick ? s.quickBodyCounts.length : s.bodyCounts.length);
  }
  if (runSimd) totalUnits += 3;
  if (runKrb) totalUnits += 2;
  totalUnits = Math.max(1, totalUnits);

  let completedUnits = 0;
  const emitProgress = (studyId: string, studyTitle: string, detail: string) => {
    completedUnits = Math.min(totalUnits, completedUnits + 1);
    options.onProgress?.({
      studyId,
      studyTitle,
      completedUnits,
      totalUnits,
      detail,
    });
  };

  const accuracyStudies: AccuracyStudyResult[] = [];
  for (const def of selectedAccuracy) {
    const res = await runAccuracyStudy(
      def,
      engines,
      adapters,
      trials,
      seed,
      quick,
      environment.timerResolutionUs,
      options.signal,
      (detail) => emitProgress(def.id, def.title, detail),
    );
    accuracyStudies.push(res);
  }

  const scalingStudies: ScalingStudyResult[] = [];
  for (const def of selectedScaling) {
    const res = await runScalingStudy(
      def,
      engines,
      adapters,
      trials,
      seed,
      quick,
      environment.timerResolutionUs,
      options.signal,
      (detail) => emitProgress(def.id, def.title, detail),
    );
    scalingStudies.push(res);
  }

  const simdStudy = runSimd
    ? await runSimdParityStudy(
        trials,
        seed,
        quick,
        options.signal,
        (detail) => emitProgress("simd-parity", "SIMD128 vs. Scalar", detail),
      )
    : null;

  const krbStudy = runKrb
    ? await runKrbAblationStudy(
        adapters,
        trials,
        seed,
        quick,
        environment.timerResolutionUs,
        options.signal,
        (detail) => emitProgress("krb-ablation", "Same-Binary KRB Ablation", detail),
      )
    : null;

  const accuracyById: Record<string, AccuracyStudyResult> = {};
  for (const s of accuracyStudies) accuracyById[s.id] = s;
  const scalingById: Record<string, ScalingStudyResult> = {};
  for (const s of scalingStudies) scalingById[s.id] = s;

  // Ensure descriptors referenced cleanly (keeps type usage clear)
  void ADAPTER_DESCRIPTORS;

  return {
    schemaVersion: 1,
    kind: "gearbox3d-study-dataset",
    createdAt: new Date().toISOString(),
    quickMode: quick,
    seed,
    trials,
    engines,
    environment,
    build: BUILD_METADATA,
    accuracyStudies,
    scalingStudies,
    simdStudy,
    krbStudy,
    accuracyById,
    scalingById,
  };
}
