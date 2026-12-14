import {
  MissingWasmArtifactError,
  detectRuntimeIsolation,
  loadIsolatedNodeEngine,
  type IsolatedNodeEngineResult,
} from "../runner/engine-loader.js";
import { createReproReport, type ReproReportV1 } from "../runner/repro-report.js";
import {
  ScenarioRunner,
  type WorldSolverOverrides,
} from "../runner/scenario-runner.js";
import { getScenario, resolveScenarioConfig } from "../scenarios/registry.js";
import type { StepInputAction } from "../scenarios/types.js";
import {
  computeStepDiff,
  summarizeComparisonHistory,
} from "./diff-analyzer.js";
import type {
  BuildSelectionSpec,
  ComparisonMode,
  ComparisonSide,
  ComparisonStepRecord,
  ComparisonSummary,
  DualComparisonRequest,
  IsolatedRuntimeClient,
  IsolatedRuntimeInitResult,
  IterationRungResult,
  IterationRungSpec,
  RuntimeInfoSummary,
  RuntimeSideConfig,
  RuntimeStepSideData,
  SceneRenderDescriptor,
  TimestepAlignmentDisclosure,
} from "./types.js";

export interface ResolvedDualPlan {
  mode: ComparisonMode;
  scenarioId: string;
  presetId: string;
  seed: number;
  targetSteps: number;
  baselineConfig: RuntimeSideConfig;
  candidateConfig: RuntimeSideConfig;
  sameBinaryEnforced: boolean;
  stepRatioDisclosure?: TimestepAlignmentDisclosure;
}

function gcdInt(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

export function computeTimestepAlignment(
  baselineDt: number,
  candidateDt: number,
): TimestepAlignmentDisclosure {
  const bDt = Number.isFinite(baselineDt) && baselineDt > 0 ? baselineDt : 1 / 60;
  const cDt = Number.isFinite(candidateDt) && candidateDt > 0 ? candidateDt : 1 / 30;
  // Quantize to microsecond units to extract clean small integer step ratios (e.g. 1/60 vs 1/30 -> 2:1)
  const bMicro = Math.max(1, Math.round(bDt * 1_000_000));
  const cMicro = Math.max(1, Math.round(cDt * 1_000_000));
  const g = gcdInt(bMicro, cMicro);
  let bSteps = Math.max(1, Math.round(cMicro / g));
  let cSteps = Math.max(1, Math.round(bMicro / g));
  // Cap extreme ratios cleanly while preserving approximate simTime match
  const maxSub = 24;
  if (bSteps > maxSub || cSteps > maxSub) {
    if (bDt <= cDt) {
      bSteps = Math.max(1, Math.min(maxSub, Math.round(cDt / bDt)));
      cSteps = 1;
    } else {
      bSteps = 1;
      cSteps = Math.max(1, Math.min(maxSub, Math.round(bDt / cDt)));
    }
  }
  const tickSimTimeSec = bSteps * bDt;
  return {
    baselineDt: bDt,
    candidateDt: cDt,
    baselineStepsPerTick: bSteps,
    candidateStepsPerTick: cSteps,
    tickSimTimeSec,
    note: `Aligned comparison ticks by simulated time (${(tickSimTimeSec * 1000).toFixed(2)} ms/tick): Baseline advances ${bSteps} step(s) at dt=${bDt.toFixed(5)} s, Candidate advances ${cSteps} step(s) at dt=${cDt.toFixed(5)} s.`,
  };
}

export function defaultBuildSpec(
  id: "current-simd" | "current-scalar" | "pinned-baseline",
  requestedMode: "st" | "mt" | "auto" = "st",
): BuildSelectionSpec {
  if (id === "current-scalar") {
    return {
      id: "current-scalar",
      label: "Diagnostic Scalar (HWY_EMU128 · ST)",
      variant: "scalar-st",
      bundleUrl: "../gearbox3d-scalar.js",
      requestedMode: "st",
    };
  }
  if (id === "pinned-baseline") {
    return {
      id: "pinned-baseline",
      label: "Pinned Release Baseline",
      variant: "custom",
      bundleUrl: "../baselines/pinned-baseline.js",
      requestedMode,
      unavailableReason:
        "No pinned release baseline bundle is bundled. Supply a local .js bundle or set GEARBOX_BASELINE_BUNDLE.",
    };
  }
  return {
    id: "current-simd",
    label: `Current Build (SIMD128 · ${requestedMode.toUpperCase()})`,
    variant: "simd-st",
    bundleUrl: "../gearbox3d.js",
    requestedMode,
  };
}

export function resolveDualComparisonPlan(
  request: DualComparisonRequest,
): ResolvedDualPlan {
  const resolved = resolveScenarioConfig(request.scenarioId, {
    presetId: request.presetId,
    seed: request.seed,
    targetSteps: request.targetSteps,
    params: request.params,
  });

  const baseDt = request.baselineDt ?? resolved.dt;
  let candDt = request.candidateDt ?? resolved.dt;
  let baselineBuild =
    request.baselineBuild ?? defaultBuildSpec("current-simd", "st");
  let candidateBuild =
    request.candidateBuild ?? defaultBuildSpec("current-simd", "st");
  let baselineOverrides: WorldSolverOverrides | undefined =
    request.baselineOverrides ? { ...request.baselineOverrides } : undefined;
  let candidateOverrides: WorldSolverOverrides | undefined =
    request.candidateOverrides ? { ...request.candidateOverrides } : undefined;
  let sameBinaryEnforced = false;
  let stepRatioDisclosure: TimestepAlignmentDisclosure | undefined;

  switch (request.mode) {
    case "release-vs-current": {
      baselineBuild =
        request.baselineBuild ?? defaultBuildSpec("pinned-baseline", "st");
      candidateBuild =
        request.candidateBuild ?? defaultBuildSpec("current-simd", "st");
      break;
    }
    case "local-experiment": {
      baselineBuild =
        request.baselineBuild ?? defaultBuildSpec("current-simd", "st");
      candidateBuild =
        request.candidateBuild ?? {
          id: "local-experiment",
          label: "Local Experiment Bundle",
          variant: "custom",
          requestedMode: "st",
          unavailableReason:
            "Select a local Gearbox3D standalone .js bundle (or pass --candidate-js / --candidate-wasm in CLI).",
        };
      break;
    }
    case "krb-ablation": {
      sameBinaryEnforced = true;
      const shared =
        request.baselineBuild ?? defaultBuildSpec("current-simd", "st");
      baselineBuild = { ...shared, requestedMode: "st" };
      candidateBuild = { ...shared, requestedMode: "st" };
      baselineOverrides = {
        ...baselineOverrides,
        hasKrb: baselineOverrides?.hasKrb ?? true,
      };
      candidateOverrides = {
        ...candidateOverrides,
        hasKrb: candidateOverrides?.hasKrb ?? false,
      };
      break;
    }
    case "simd-vs-scalar": {
      baselineBuild =
        request.baselineBuild ?? defaultBuildSpec("current-simd", "st");
      candidateBuild =
        request.candidateBuild ?? defaultBuildSpec("current-scalar", "st");
      break;
    }
    case "thread-count": {
      sameBinaryEnforced = true;
      const shared =
        request.baselineBuild ?? defaultBuildSpec("current-simd", "st");
      baselineBuild = {
        ...shared,
        label: `${shared.label.replace(/\s*\([^)]*\)$/, "")} (ST · 1 thread)`,
        requestedMode: "st",
      };
      candidateBuild = {
        ...(request.candidateBuild ?? shared),
        label: `${shared.label.replace(/\s*\([^)]*\)$/, "")} (MT · 4 threads)`,
        requestedMode: "mt",
      };
      break;
    }
    case "timestep-sweep": {
      sameBinaryEnforced = true;
      const shared =
        request.baselineBuild ?? defaultBuildSpec("current-simd", "st");
      baselineBuild = { ...shared, requestedMode: "st" };
      candidateBuild = { ...shared, requestedMode: "st" };
      candDt = request.candidateDt ?? baseDt * 2;
      stepRatioDisclosure = computeTimestepAlignment(baseDt, candDt);
      break;
    }
    case "iteration-sweep": {
      sameBinaryEnforced = true;
      const shared =
        request.baselineBuild ?? defaultBuildSpec("current-simd", "st");
      baselineBuild = { ...shared, requestedMode: "st" };
      candidateBuild = { ...shared, requestedMode: "st" };
      candidateOverrides = {
        velocityIterations: candidateOverrides?.velocityIterations ?? 4,
        positionIterations: candidateOverrides?.positionIterations ?? 2,
        ...(candidateOverrides?.hasKrb !== undefined
          ? { hasKrb: candidateOverrides.hasKrb }
          : {}),
        ...(candidateOverrides?.velocitySubSteps !== undefined
          ? { velocitySubSteps: candidateOverrides.velocitySubSteps }
          : {}),
      };
      break;
    }
  }

  const targetTicks = stepRatioDisclosure
    ? Math.max(
        1,
        Math.round(
          (resolved.targetSteps * baseDt) / stepRatioDisclosure.tickSimTimeSec,
        ),
      )
    : resolved.targetSteps;

  return {
    mode: request.mode,
    scenarioId: resolved.scenario.id,
    presetId: resolved.presetId,
    seed: resolved.seed,
    targetSteps: targetTicks,
    sameBinaryEnforced,
    stepRatioDisclosure,
    baselineConfig: {
      side: "baseline",
      build: baselineBuild,
      scenarioId: resolved.scenario.id,
      presetId: resolved.presetId,
      seed: resolved.seed,
      dt: baseDt,
      targetSteps: stepRatioDisclosure
        ? targetTicks * stepRatioDisclosure.baselineStepsPerTick
        : targetTicks,
      params: { ...resolved.params },
      worldOverrides: baselineOverrides,
      actions: request.actions ? request.actions.map((a) => ({ ...a })) : [],
      enableDiagnostics: Boolean(request.enableDiagnostics),
      pauseOnFirstFailure: Boolean(request.pauseOnFirstFailure),
    },
    candidateConfig: {
      side: "candidate",
      build: candidateBuild,
      scenarioId: resolved.scenario.id,
      presetId: resolved.presetId,
      seed: resolved.seed,
      dt: candDt,
      targetSteps: stepRatioDisclosure
        ? targetTicks * stepRatioDisclosure.candidateStepsPerTick
        : targetTicks,
      params: { ...resolved.params },
      worldOverrides: candidateOverrides,
      actions: request.actions ? request.actions.map((a) => ({ ...a })) : [],
      enableDiagnostics: Boolean(request.enableDiagnostics),
      pauseOnFirstFailure: Boolean(request.pauseOnFirstFailure),
    },
  };
}

function snapshotRunnerSide(
  runner: ScenarioRunner,
  physicsStepMs: number,
): RuntimeStepSideData {
  const summary = runner.getSummary();
  const step = runner.getStep();
  const cfg = runner.getConfig();
  return {
    step,
    simTimeSec: step * cfg.dt,
    physicsStepMs,
    measurements: summary.finalMeasurements,
    invariants: summary.invariants,
    failedInvariants: summary.failedInvariants,
    firstFailure: summary.firstFailure ?? null,
    bodies: runner.getBodyStates(),
    allInvariantsPassed: summary.allInvariantsPassed,
  };
}

/**
 * Headless Node IsolatedRuntimeClient backed by loadIsolatedNodeEngine() so each side
 * gets a completely fresh Emscripten Module, WASM heap, and ScenarioRunner instance.
 */
export class NodeIsolatedRuntimeClient implements IsolatedRuntimeClient {
  readonly side: ComparisonSide;
  private loaded: IsolatedNodeEngineResult | null = null;
  private runner: ScenarioRunner | null = null;
  private runtimeInfo: RuntimeInfoSummary;

  constructor(side: ComparisonSide) {
    this.side = side;
    const { crossOriginIsolated, sharedArrayBuffer } = detectRuntimeIsolation();
    this.runtimeInfo = {
      side,
      buildId: "uninitialized",
      buildLabel: "Uninitialized",
      buildHash: "missing",
      environment: "node",
      requestedMode: "st",
      actualMode: "st",
      threads: 1,
      crossOriginIsolated,
      sharedArrayBuffer,
      available: false,
      dt: 1 / 60,
    };
  }

  async init(config: RuntimeSideConfig): Promise<IsolatedRuntimeInitResult> {
    await this.dispose();
    const { crossOriginIsolated, sharedArrayBuffer } = detectRuntimeIsolation();
    const requestedMode = config.build.requestedMode ?? "st";
    const dt = config.dt ?? 1 / 60;

    // MT requires Web Worker + crossOriginIsolated + SharedArrayBuffer; Node CLI ST-only must disclose clearly.
    if (requestedMode === "mt") {
      this.runtimeInfo = {
        side: this.side,
        buildId: config.build.id,
        buildLabel: config.build.label,
        buildHash: "unavailable",
        environment: "node",
        requestedMode: "mt",
        actualMode: "st",
        threads: 1,
        crossOriginIsolated,
        sharedArrayBuffer,
        available: false,
        unavailableReason:
          "Multithreaded WASM (pthreads, PTHREAD_POOL_SIZE=4) requires browser crossOriginIsolated + SharedArrayBuffer + Web Workers; cannot run MT in headless Node without silent ST substitution.",
        worldOverrides: config.worldOverrides,
        dt,
      };
      return { runtime: this.runtimeInfo, initialStep: null };
    }

    if (
      config.build.unavailableReason &&
      !config.build.wasmPath &&
      !config.build.jsGluePath &&
      config.build.variant === "custom"
    ) {
      this.runtimeInfo = {
        side: this.side,
        buildId: config.build.id,
        buildLabel: config.build.label,
        buildHash: "missing",
        environment: "node",
        requestedMode,
        actualMode: "st",
        threads: 1,
        crossOriginIsolated,
        sharedArrayBuffer,
        available: false,
        unavailableReason: config.build.unavailableReason,
        worldOverrides: config.worldOverrides,
        dt,
      };
      return { runtime: this.runtimeInfo, initialStep: null };
    }

    try {
      this.loaded = await loadIsolatedNodeEngine({
        variant: config.build.variant ?? "simd-st",
        jsGluePath: config.build.jsGluePath,
        wasmPath: config.build.wasmPath,
        gearboxModulePath: config.build.gearboxModulePath,
      });
    } catch (err) {
      const msg = (err as Error).message;
      this.runtimeInfo = {
        side: this.side,
        buildId: config.build.id,
        buildLabel: config.build.label,
        buildHash: "missing",
        environment: "node",
        requestedMode,
        actualMode: "st",
        threads: 1,
        crossOriginIsolated,
        sharedArrayBuffer,
        available: false,
        unavailableReason:
          err instanceof MissingWasmArtifactError ? msg : `Load failed: ${msg}`,
        worldOverrides: config.worldOverrides,
        dt,
      };
      return { runtime: this.runtimeInfo, initialStep: null };
    }

    const scenario = getScenario(config.scenarioId);
    if (!scenario) {
      throw new Error(`Unknown scenario "${config.scenarioId}"`);
    }

    this.runner = new ScenarioRunner(this.loaded.engine, scenario, {
      presetId: config.presetId,
      seed: config.seed,
      dt: config.dt,
      targetSteps: config.targetSteps,
      params: config.params,
      worldOverrides: config.worldOverrides,
      actions: config.actions,
      enableDiagnostics: config.enableDiagnostics,
      pauseOnFirstFailure: config.pauseOnFirstFailure,
      telemetryConfig: { maxSamples: Infinity },
    });

    const initialSnap = this.runner.init();
    this.runtimeInfo = {
      side: this.side,
      buildId: config.build.id,
      buildLabel: config.build.label,
      buildHash: this.loaded.buildHash,
      environment: "node",
      requestedMode,
      actualMode: this.loaded.runtime.actualMode,
      threads: this.loaded.runtime.actualMode === "mt" ? 4 : 1,
      crossOriginIsolated: this.loaded.runtime.crossOriginIsolated,
      sharedArrayBuffer: this.loaded.runtime.sharedArrayBuffer,
      available: true,
      worldOverrides: config.worldOverrides,
      dt: this.runner.getConfig().dt,
    };

    return {
      runtime: this.runtimeInfo,
      initialStep: snapshotRunnerSide(this.runner, initialSnap.physicsStepMs),
    };
  }

  async step(
    count: number,
    opts?: { stopOnFailure?: boolean },
  ): Promise<RuntimeStepSideData> {
    if (!this.runner) {
      throw new Error(`NodeIsolatedRuntimeClient(${this.side}) is not initialized.`);
    }
    const n = Math.max(0, Math.trunc(count));
    let lastMs = 0;
    for (let i = 0; i < n; i++) {
      const snap = this.runner.stepOnce();
      lastMs = snap.physicsStepMs;
      if (
        (opts?.stopOnFailure || this.runner.getPauseOnFirstFailure()) &&
        snap.invariants.some((inv) => !inv.passed)
      ) {
        break;
      }
    }
    return snapshotRunnerSide(this.runner, lastMs);
  }

  async enqueueAction(
    action: Omit<StepInputAction, "step"> & { step?: number },
  ): Promise<StepInputAction> {
    if (!this.runner) {
      throw new Error(`NodeIsolatedRuntimeClient(${this.side}) is not initialized.`);
    }
    return this.runner.enqueueAction(action);
  }

  async replayToStep(
    targetStep: number,
    actions?: StepInputAction[],
  ): Promise<RuntimeStepSideData> {
    if (!this.runner) {
      throw new Error(`NodeIsolatedRuntimeClient(${this.side}) is not initialized.`);
    }
    this.runner.replayToStep(targetStep, actions);
    return snapshotRunnerSide(this.runner, 0);
  }

  async exportReproReport(meta?: {
    selectedBodyId?: number | null;
    cameraPresetId?: string;
  }): Promise<ReproReportV1> {
    if (!this.runner || !this.loaded) {
      throw new Error(`NodeIsolatedRuntimeClient(${this.side}) is not initialized.`);
    }
    const report = createReproReport(this.runner, {
      runtime: this.loaded.runtime,
      selectedBodyId: meta?.selectedBodyId ?? null,
      cameraPresetId: meta?.cameraPresetId,
    });
    if (this.loaded.buildHash) {
      report.build.wasmStSha256 = this.loaded.buildHash;
    }
    return report;
  }

  getRuntimeInfo(): RuntimeInfoSummary {
    return { ...this.runtimeInfo };
  }

  getRunner(): ScenarioRunner | null {
    return this.runner;
  }

  async dispose(): Promise<void> {
    if (this.runner) {
      this.runner.dispose();
      this.runner = null;
    }
    this.loaded = null;
  }
}

export class DualBuildOrchestrator {
  private readonly baselineClient: IsolatedRuntimeClient;
  private readonly candidateClient: IsolatedRuntimeClient;
  private plan: ResolvedDualPlan | null = null;
  private request: DualComparisonRequest | null = null;
  private history: ComparisonStepRecord[] = [];
  private sharedActions: StepInputAction[] = [];
  private currentTick = 0;
  private sceneDescriptor: SceneRenderDescriptor | null = null;
  private disposed = false;

  constructor(
    baselineClient: IsolatedRuntimeClient,
    candidateClient: IsolatedRuntimeClient,
  ) {
    this.baselineClient = baselineClient;
    this.candidateClient = candidateClient;
  }

  async init(request: DualComparisonRequest): Promise<{
    summary: ComparisonSummary;
    initialRecord: ComparisonStepRecord | null;
    sceneDescriptor: SceneRenderDescriptor | null;
  }> {
    this.disposed = false;
    this.request = { ...request };
    this.plan = resolveDualComparisonPlan(request);
    this.history = [];
    this.sharedActions = request.actions
      ? request.actions.map((a) => ({ ...a }))
      : [];
    this.currentTick = 0;

    const [baseRes, candRes] = await Promise.all([
      this.baselineClient.init(this.plan.baselineConfig),
      this.candidateClient.init(this.plan.candidateConfig),
    ]);

    this.sceneDescriptor =
      candRes.sceneDescriptor ?? baseRes.sceneDescriptor ?? null;

    let initialRecord: ComparisonStepRecord | null = null;
    if (
      baseRes.runtime.available &&
      candRes.runtime.available &&
      baseRes.initialStep &&
      candRes.initialStep
    ) {
      const diff = computeStepDiff(baseRes.initialStep, candRes.initialStep);
      initialRecord = {
        step: 0,
        simTimeSec: 0,
        baseline: baseRes.initialStep,
        candidate: candRes.initialStep,
        diff,
      };
      this.history.push(initialRecord);
    }

    return {
      summary: this.getSummary(),
      initialRecord,
      sceneDescriptor: this.sceneDescriptor,
    };
  }

  async step(
    ticks = 1,
    opts?: { stopOnFailure?: boolean },
  ): Promise<ComparisonStepRecord | null> {
    if (!this.plan || this.disposed) {
      throw new Error("DualBuildOrchestrator is not initialized.");
    }
    const baseInfo = this.baselineClient.getRuntimeInfo();
    const candInfo = this.candidateClient.getRuntimeInfo();
    if (!baseInfo.available || !candInfo.available) {
      return null;
    }

    const baseSubSteps =
      this.plan.stepRatioDisclosure?.baselineStepsPerTick ?? 1;
    const candSubSteps =
      this.plan.stepRatioDisclosure?.candidateStepsPerTick ?? 1;
    const count = Math.max(0, Math.trunc(ticks));
    const stopOnFailure =
      opts?.stopOnFailure ?? Boolean(this.request?.pauseOnFirstFailure);

    let lastRecord: ComparisonStepRecord | null =
      this.history[this.history.length - 1] ?? null;

    for (let i = 0; i < count; i++) {
      const [baseStep, candStep] = await Promise.all([
        this.baselineClient.step(baseSubSteps, { stopOnFailure }),
        this.candidateClient.step(candSubSteps, { stopOnFailure }),
      ]);
      this.currentTick += 1;
      const diff = computeStepDiff(baseStep, candStep);
      const record: ComparisonStepRecord = {
        step: this.currentTick,
        simTimeSec: candStep.simTimeSec,
        baseline: baseStep,
        candidate: candStep,
        diff,
      };
      this.history.push(record);
      lastRecord = record;

      if (
        stopOnFailure &&
        (baseStep.failedInvariants.length > 0 ||
          candStep.failedInvariants.length > 0 ||
          baseStep.firstFailure !== null ||
          candStep.firstFailure !== null)
      ) {
        break;
      }
    }

    return lastRecord;
  }

  async enqueueSharedAction(
    action: Omit<StepInputAction, "step"> & { step?: number },
  ): Promise<StepInputAction> {
    if (!this.plan || this.disposed) {
      throw new Error("DualBuildOrchestrator is not initialized.");
    }
    const baseSubSteps =
      this.plan.stepRatioDisclosure?.baselineStepsPerTick ?? 1;
    const candSubSteps =
      this.plan.stepRatioDisclosure?.candidateStepsPerTick ?? 1;
    const tick =
      action.step !== undefined ? Math.max(0, Math.trunc(action.step)) : this.currentTick;

    const baseAction: StepInputAction = {
      step: tick * baseSubSteps,
      type: action.type,
      payload: { ...(action.payload ?? {}) },
    };
    const candAction: StepInputAction = {
      step: tick * candSubSteps,
      type: action.type,
      payload: { ...(action.payload ?? {}) },
    };

    const baseInfo = this.baselineClient.getRuntimeInfo();
    const candInfo = this.candidateClient.getRuntimeInfo();
    const ops: Array<Promise<unknown>> = [];
    if (baseInfo.available) ops.push(this.baselineClient.enqueueAction(baseAction));
    if (candInfo.available) ops.push(this.candidateClient.enqueueAction(candAction));
    await Promise.all(ops);

    const recorded: StepInputAction = {
      step: tick,
      type: action.type,
      payload: { ...(action.payload ?? {}) },
    };
    this.sharedActions.push(recorded);
    return recorded;
  }

  async exportSideReproReport(
    side: ComparisonSide,
    meta?: { selectedBodyId?: number | null; cameraPresetId?: string },
  ): Promise<ReproReportV1> {
    const client =
      side === "baseline" ? this.baselineClient : this.candidateClient;
    return client.exportReproReport(meta);
  }

  getHistory(): ComparisonStepRecord[] {
    return this.history;
  }

  getRecordAtStep(step: number): ComparisonStepRecord | null {
    if (this.history.length === 0) return null;
    const found = this.history.find((r) => r.step === step);
    if (found) return found;
    const clamped = Math.max(0, Math.min(this.history.length - 1, step));
    return this.history[clamped] ?? null;
  }

  getSharedActions(): StepInputAction[] {
    return this.sharedActions.map((a) => ({ ...a, payload: { ...a.payload } }));
  }

  getSceneDescriptor(): SceneRenderDescriptor | null {
    return this.sceneDescriptor;
  }

  getPlan(): ResolvedDualPlan | null {
    return this.plan;
  }

  getCurrentTick(): number {
    return this.currentTick;
  }

  getSummary(): ComparisonSummary {
    if (!this.plan) {
      throw new Error("DualBuildOrchestrator is not initialized.");
    }
    return summarizeComparisonHistory({
      mode: this.plan.mode,
      scenarioId: this.plan.scenarioId,
      presetId: this.plan.presetId,
      seed: this.plan.seed,
      targetSteps: this.plan.targetSteps,
      baselineRuntime: this.baselineClient.getRuntimeInfo(),
      candidateRuntime: this.candidateClient.getRuntimeInfo(),
      history: this.history,
      thresholds: this.request?.thresholds,
      stepRatioDisclosure: this.plan.stepRatioDisclosure,
      sameBinaryEnforced: this.plan.sameBinaryEnforced,
    });
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    await Promise.all([
      this.baselineClient.dispose(),
      this.candidateClient.dispose(),
    ]);
  }
}

/**
 * Convenience headless Node dual-runtime runner that instantiates two isolated
 * NodeIsolatedRuntimeClient instances, runs the comparison, and cleans up.
 */
export async function runHeadlessDualComparison(
  request: DualComparisonRequest,
): Promise<{
  summary: ComparisonSummary;
  history: ComparisonStepRecord[];
  candidateReproReport?: ReproReportV1;
  baselineReproReport?: ReproReportV1;
}> {
  const baseClient = new NodeIsolatedRuntimeClient("baseline");
  const candClient = new NodeIsolatedRuntimeClient("candidate");
  const orchestrator = new DualBuildOrchestrator(baseClient, candClient);
  try {
    const initRes = await orchestrator.init(request);
    if (
      initRes.summary.classification !== "runtime-unavailable" &&
      initRes.summary.targetSteps > 0
    ) {
      await orchestrator.step(initRes.summary.targetSteps, {
        stopOnFailure: Boolean(request.pauseOnFirstFailure),
      });
    }
    const summary = orchestrator.getSummary();
    let candidateReproReport: ReproReportV1 | undefined;
    let baselineReproReport: ReproReportV1 | undefined;
    if (summary.candidateRuntime.available) {
      candidateReproReport = await orchestrator.exportSideReproReport("candidate");
    }
    if (summary.baselineRuntime.available) {
      baselineReproReport = await orchestrator.exportSideReproReport("baseline");
    }
    return {
      summary,
      history: orchestrator.getHistory().slice(),
      candidateReproReport,
      baselineReproReport,
    };
  } finally {
    await orchestrator.dispose();
  }
}

export const DEFAULT_ITERATION_RUNGS: readonly IterationRungSpec[] = [
  { label: "Low (2 vel / 1 pos)", velocityIterations: 2, positionIterations: 1 },
  { label: "Reduced (4 vel / 2 pos)", velocityIterations: 4, positionIterations: 2 },
  { label: "Default (10 vel / 4 pos)", velocityIterations: 10, positionIterations: 4 },
  { label: "High (20 vel / 8 pos)", velocityIterations: 20, positionIterations: 8 },
] as const;

export async function runIterationSweepMatrix(
  request: Omit<DualComparisonRequest, "mode" | "candidateOverrides">,
  rungs: readonly IterationRungSpec[] = DEFAULT_ITERATION_RUNGS,
  createClient: (side: ComparisonSide) => IsolatedRuntimeClient = (side) =>
    new NodeIsolatedRuntimeClient(side),
): Promise<IterationRungResult[]> {
  const results: IterationRungResult[] = [];
  for (const rung of rungs) {
    const baseClient = createClient("baseline");
    const candClient = createClient("candidate");
    const orchestrator = new DualBuildOrchestrator(baseClient, candClient);
    try {
      const initRes = await orchestrator.init({
        ...request,
        mode: "iteration-sweep",
        candidateOverrides: {
          velocityIterations: rung.velocityIterations,
          positionIterations: rung.positionIterations,
        },
      });
      if (initRes.summary.classification !== "runtime-unavailable") {
        await orchestrator.step(initRes.summary.targetSteps, {
          stopOnFailure: Boolean(request.pauseOnFirstFailure),
        });
      }
      const summary = orchestrator.getSummary();
      const history = orchestrator.getHistory();
      const stepTimes = history
        .slice(1)
        .map((h) => h.candidate.physicsStepMs)
        .filter((v) => Number.isFinite(v));
      const meanPhysicsStepMs =
        stepTimes.length > 0
          ? stepTimes.reduce((a, b) => a + b, 0) / stepTimes.length
          : 0;
      results.push({
        rung,
        classification: summary.classification,
        candidatePassed: summary.candidateFailedIds.length === 0,
        firstFailedInvariantStep: summary.candidateFirstFailureStep,
        peakMaxPositionDiffM: summary.peakMaxPositionDiffM,
        peakMaxMeasurementDiff: summary.peakMaxMeasurementDiff,
        meanPhysicsStepMs,
      });
    } finally {
      await orchestrator.dispose();
    }
  }
  return results;
}
