import type { Gearbox3D } from "../../../typescript/src/engine.js";
import type { World } from "../../../typescript/src/world.js";
import { createSeededRng, type SeededRng } from "../scenarios/prng.js";
import { resolveScenarioConfig } from "../scenarios/registry.js";
import type {
  InvariantResult,
  ResolvedScenarioConfig,
  ScenarioContext,
  ScenarioDefinition,
  ScenarioOverrides,
  StepInputAction,
  VisualHint,
} from "../scenarios/types.js";
import {
  TelemetryRecorder,
  type TelemetryRecorderConfig,
  type TelemetrySample,
  type TelemetrySummary,
} from "../telemetry/telemetry-recorder.js";

export interface BodyStateSnapshot {
  id: number | undefined;
  internalId: number;
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  vx: number;
  vy: number;
  vz: number;
}

export interface StepSnapshot {
  step: number;
  simTimeSec: number;
  physicsStepMs: number;
  measurements: Record<string, number>;
  invariants: InvariantResult[];
  telemetrySample: TelemetrySample;
}

export interface RunSummary {
  scenarioId: string;
  revision: number;
  presetId: string;
  seed: number;
  dt: number;
  steps: number;
  referenceValid: boolean;
  allInvariantsPassed: boolean;
  finalMeasurements: Record<string, number>;
  invariants: InvariantResult[];
  failedInvariants: InvariantResult[];
  telemetrySummary: TelemetrySummary;
  history?: StepSnapshot[];
}

export interface ScenarioRunnerOptions extends ScenarioOverrides {
  actions?: StepInputAction[];
  telemetryConfig?: TelemetryRecorderConfig;
}

function nowMs(): number {
  return typeof performance !== "undefined" &&
    typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

export class ScenarioRunner {
  private readonly engine: Gearbox3D;
  private readonly scenario: ScenarioDefinition;
  private options: ScenarioRunnerOptions;
  private config: ResolvedScenarioConfig;
  private world: World | null = null;
  private ctx: ScenarioContext | null = null;
  private rng: SeededRng;
  private telemetry: TelemetryRecorder;
  private visualHints = new Map<number, VisualHint>();
  private meta = new Map<string, unknown>();
  private actions: StepInputAction[] = [];
  private currentStep = 0;
  private latestMeasurements: Record<string, number> = {};
  private latestInvariants: InvariantResult[] = [];
  private recordedInvariants = new Map<string, InvariantResult>();
  private failedInvariants: InvariantResult[] = [];
  private disposed = false;

  constructor(
    engine: Gearbox3D,
    scenario: ScenarioDefinition,
    options: ScenarioRunnerOptions = {},
  ) {
    this.engine = engine;
    this.scenario = scenario;
    this.options = { ...options };
    this.config = resolveScenarioConfig(scenario.id, options);
    this.rng = createSeededRng(this.config.seed);
    this.telemetry = new TelemetryRecorder(options.telemetryConfig);
    this.actions = (options.actions ?? []).map((a) => ({
      step: a.step,
      type: a.type,
      payload: { ...a.payload },
    }));
  }

  init(): StepSnapshot {
    if (this.world) {
      this.teardownWorld();
    }
    this.disposed = false;
    this.config = resolveScenarioConfig(this.scenario.id, this.options);
    this.rng = createSeededRng(this.config.seed);
    this.telemetry.reset();
    this.visualHints.clear();
    this.meta.clear();
    this.currentStep = 0;
    this.latestInvariants = [];
    this.recordedInvariants.clear();
    this.failedInvariants = [];

    const world = this.engine.createWorld();
    world.setTimeStep(this.config.dt);
    this.world = world;

    const ctx: ScenarioContext = {
      engine: this.engine,
      world,
      seed: this.config.seed,
      rng: this.rng,
      dt: this.config.dt,
      params: { ...this.config.params },
      registerVisual: (hint: VisualHint) => {
        this.visualHints.set(hint.bodyId, hint);
      },
      setMeta: (key: string, value: unknown) => {
        this.meta.set(key, value);
      },
      getMeta: <T = unknown>(key: string): T | undefined => {
        return this.meta.get(key) as T | undefined;
      },
    };
    this.ctx = ctx;

    this.scenario.setup(ctx);

    const measurements = this.scenario.measure(ctx, 0);
    const invariants =
      this.scenario.checkInvariants?.(ctx, 0, measurements) ?? [];
    this.recordInvariants(invariants);
    this.latestMeasurements = measurements;
    this.latestInvariants = invariants;

    const telemetrySample = this.recordTelemetry(0, 0, measurements);
    return {
      step: 0,
      simTimeSec: 0,
      physicsStepMs: 0,
      measurements,
      invariants,
      telemetrySample,
    };
  }

  stepOnce(): StepSnapshot {
    if (!this.world || !this.ctx || this.disposed) {
      throw new Error("ScenarioRunner is not initialized or has been disposed.");
    }

    const ctx = this.ctx;
    const world = this.world;

    if (this.scenario.applyAction) {
      for (const action of this.actions) {
        if (action.step === this.currentStep) {
          this.scenario.applyAction(ctx, action);
        }
      }
    }

    const t0 = nowMs();
    world.step();
    const physicsStepMs = Math.max(0, nowMs() - t0);

    this.currentStep += 1;
    const step = this.currentStep;
    const measurements = this.scenario.measure(ctx, step);
    const invariants =
      this.scenario.checkInvariants?.(ctx, step, measurements) ?? [];

    this.recordInvariants(invariants);
    this.latestMeasurements = measurements;
    this.latestInvariants = invariants;

    const telemetrySample = this.recordTelemetry(
      step,
      physicsStepMs,
      measurements,
    );

    return {
      step,
      simTimeSec: step * this.config.dt,
      physicsStepMs,
      measurements,
      invariants,
      telemetrySample,
    };
  }

  stepMany(
    count: number,
    opts: { stopOnFailure?: boolean; collectHistory?: boolean } = {},
  ): RunSummary {
    const history: StepSnapshot[] | undefined = opts.collectHistory
      ? []
      : undefined;

    for (let i = 0; i < count; i++) {
      const snap = this.stepOnce();
      if (history) history.push(snap);
      if (opts.stopOnFailure && snap.invariants.some((inv) => !inv.passed)) {
        break;
      }
    }

    return this.getSummary(history);
  }

  enqueueAction(
    action: Omit<StepInputAction, "step"> & { step?: number },
  ): StepInputAction {
    const scheduled: StepInputAction = {
      step: action.step ?? this.currentStep,
      type: action.type,
      payload: { ...action.payload },
    };
    this.actions.push(scheduled);
    return scheduled;
  }

  reset(overrides?: ScenarioOverrides): StepSnapshot {
    if (overrides) {
      this.options = {
        ...this.options,
        ...overrides,
        params: overrides.params
          ? { ...(this.options.params ?? {}), ...overrides.params }
          : overrides.presetId
            ? undefined
            : this.options.params,
      };
    }
    this.actions = (this.options.actions ?? []).map((a) => ({
      step: a.step,
      type: a.type,
      payload: { ...a.payload },
    }));
    return this.init();
  }

  dispose(): void {
    if (this.disposed) return;
    this.teardownWorld();
    this.disposed = true;
  }

  getScenario(): ScenarioDefinition {
    return this.scenario;
  }

  getConfig(): ResolvedScenarioConfig {
    return this.config;
  }

  getWorld(): World | null {
    return this.world;
  }

  getStep(): number {
    return this.currentStep;
  }

  getVisualHints(): ReadonlyMap<number, VisualHint> {
    return this.visualHints;
  }

  getTelemetry(): TelemetryRecorder {
    return this.telemetry;
  }

  getLatestMeasurements(): Record<string, number> {
    return { ...this.latestMeasurements };
  }

  getLatestInvariants(): InvariantResult[] {
    return this.latestInvariants.slice();
  }

  getAllInvariants(): InvariantResult[] {
    return Array.from(this.recordedInvariants.values());
  }

  getActions(): StepInputAction[] {
    return this.actions.map((a) => ({
      step: a.step,
      type: a.type,
      payload: { ...a.payload },
    }));
  }

  getBodyStates(): BodyStateSnapshot[] {
    if (!this.world) return [];
    const out: BodyStateSnapshot[] = [];
    this.world.iterateBodies((b) => {
      out.push({
        id: b.id,
        internalId: b.internalId,
        x: b.x,
        y: b.y,
        z: b.z,
        qx: b.qx,
        qy: b.qy,
        qz: b.qz,
        qw: b.qw,
        vx: b.vx,
        vy: b.vy,
        vz: b.vz,
      });
    });
    out.sort((a, b) => (a.id ?? a.internalId) - (b.id ?? b.internalId));
    return out;
  }

  getSummary(history?: StepSnapshot[]): RunSummary {
    const invariants = this.getAllInvariants();
    const failed = this.failedInvariants.slice();
    return {
      scenarioId: this.scenario.id,
      revision: this.scenario.revision,
      presetId: this.config.presetId,
      seed: this.config.seed,
      dt: this.config.dt,
      steps: this.currentStep,
      referenceValid: this.config.referenceValid,
      allInvariantsPassed:
        failed.length === 0 && invariants.every((inv) => inv.passed),
      finalMeasurements: { ...this.latestMeasurements },
      invariants,
      failedInvariants: failed,
      telemetrySummary: this.telemetry.getSummary(),
      ...(history ? { history } : {}),
    };
  }

  private recordInvariants(invariants: InvariantResult[]): void {
    for (const inv of invariants) {
      this.recordedInvariants.set(inv.id, inv);
      if (!inv.passed) {
        this.failedInvariants.push(inv);
      }
    }
  }

  private recordTelemetry(
    step: number,
    physicsStepMs: number,
    measurements: Record<string, number>,
  ): TelemetrySample {
    const world = this.world!;
    let sleepingCount = 0;
    world.iterateBodies((b) => {
      if (b.isSleeping) sleepingCount++;
    });

    return this.telemetry.recordStep({
      step,
      simTimeSec: step * this.config.dt,
      physicsStepMs,
      wasmHeapBytes: this.engine.getWasmMemory(),
      worldEstimatedBytes: world.getMemoryUsage(),
      bodyCount: world.getBodyCount(),
      fixtureCount: world.getFixtureCount(),
      sleepingCount,
      measurements,
    });
  }

  private teardownWorld(): void {
    if (this.ctx && this.scenario.teardown) {
      this.scenario.teardown(this.ctx);
    }
    if (this.world) {
      this.world.destroy();
      this.world = null;
    }
    this.ctx = null;
    this.visualHints.clear();
    this.meta.clear();
  }
}
