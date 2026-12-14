import type { FlatWater } from "../../../typescript/src/Buoyancy.js";
import { BODY_TYPES } from "../../../typescript/src/constants.js";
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
import { ActionDispatcher, type DragLineState } from "./action-dispatcher.js";
import {
  AnomalyMonitor,
  mergeAnomalyMonitorConfig,
  type AnomalyMonitorConfig,
  type PartialAnomalyMonitorConfig,
} from "./anomaly-monitor.js";
import {
  BODY_METRIC_DEFS,
  inspectBody,
  sampleBodyMetric,
  type BodyInspectionSnapshot,
  type BodyMetricQuantity,
  type PinnedBodyMetric,
} from "./body-inspector.js";
import {
  RewindRingBuffer,
  captureRewindFrame,
  type DiagnosticSnapshot,
  type RewindFrame,
} from "./rewind-buffer.js";
import type { QueryVisuals } from "../renderer/types.js";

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

export interface PhysicsEventRecord {
  step: number;
  simTimeSec: number;
  type: "collisionStart" | "collisionEnd" | "sleep" | "wake";
  bodyIdA: number;
  bodyIdB?: number;
  fixtureIdA?: number;
  fixtureIdB?: number;
  impulse?: number;
}

export interface EnvironmentState {
  gravity: [number, number, number];
  hasKrb: boolean;
  velocityIterations: number;
  positionIterations: number;
  water: FlatWater | null;
  air: {
    density: number;
    velocity: [number, number, number];
  };
}

export interface StepSnapshot {
  step: number;
  simTimeSec: number;
  physicsStepMs: number;
  measurements: Record<string, number>;
  invariants: InvariantResult[];
  telemetrySample: TelemetrySample;
}

export interface FirstFailureRecord {
  step: number;
  simTimeSec: number;
  failedChecks: InvariantResult[];
  affectedBodyIds: number[];
  measurements: Record<string, number>;
  precedingSamples: TelemetrySample[];
  precedingEvents: PhysicsEventRecord[];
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
  firstFailure?: FirstFailureRecord | null;
  telemetrySummary: TelemetrySummary;
  history?: StepSnapshot[];
}

export interface ScenarioRunnerOptions extends ScenarioOverrides {
  actions?: StepInputAction[];
  telemetryConfig?: TelemetryRecorderConfig;
  captureEvents?: boolean;
  maxEvents?: number;
  pauseOnFirstFailure?: boolean;
  enableDiagnostics?: boolean;
  monitorOverrides?: PartialAnomalyMonitorConfig;
  historyCapacity?: number;
}

interface InternalScheduledAction extends StepInputAction {
  origin: "user" | "scenario";
  executed: boolean;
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
  private dispatcher = new ActionDispatcher();
  private visualHints = new Map<number, VisualHint>();
  private meta = new Map<string, unknown>();
  private actions: InternalScheduledAction[] = [];
  private pinnedMetrics = new Map<string, PinnedBodyMetric>();
  private events: PhysicsEventRecord[] = [];
  private activeContactSets = new Map<number, Set<number>>();
  private environmentState: EnvironmentState = {
    gravity: [0, -9.81, 0],
    hasKrb: true,
    velocityIterations: 10,
    positionIterations: 4,
    water: null,
    air: { density: 0, velocity: [0, 0, 0] },
  };
  private sceneRevision = 0;
  private referenceInvalidatedByActions = false;
  private currentStep = 0;
  private latestMeasurements: Record<string, number> = {};
  private latestInvariants: InvariantResult[] = [];
  private recordedInvariants = new Map<string, InvariantResult>();
  private failedInvariants: InvariantResult[] = [];
  private monitor: AnomalyMonitor;
  private rewindBuffer: RewindRingBuffer;
  private diagnosticsEnabled: boolean;
  private pauseOnFirstFailure: boolean;
  private firstFailure: FirstFailureRecord | null = null;
  private pausedOnFailure = false;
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
    this.monitor = new AnomalyMonitor(
      mergeAnomalyMonitorConfig(scenario.monitors, options.monitorOverrides),
    );
    this.rewindBuffer = new RewindRingBuffer(options.historyCapacity ?? 0);
    this.diagnosticsEnabled = Boolean(options.enableDiagnostics);
    this.pauseOnFirstFailure = Boolean(options.pauseOnFirstFailure);
    this.actions = (options.actions ?? []).map((a) => ({
      step: a.step,
      type: a.type,
      payload: { ...a.payload },
      origin: "user",
      executed: false,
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
    this.dispatcher.reset();
    this.visualHints.clear();
    this.meta.clear();
    this.events = [];
    this.activeContactSets.clear();
    this.currentStep = 0;
    this.latestInvariants = [];
    this.recordedInvariants.clear();
    this.failedInvariants = [];
    this.firstFailure = null;
    this.pausedOnFailure = false;
    this.monitor.setConfig(
      mergeAnomalyMonitorConfig(
        this.scenario.monitors,
        this.options.monitorOverrides,
      ),
    );
    this.monitor.reset();
    this.rewindBuffer.clear();
    this.referenceInvalidatedByActions = false;

    for (const a of this.actions) {
      a.executed = false;
    }

    const world = this.engine.createWorld();
    world.setTimeStep(this.config.dt);
    if (this.diagnosticsEnabled) {
      world.setDiagnosticsEnabled(true);
    }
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
      unregisterVisual: (bodyId: number) => {
        this.visualHints.delete(bodyId);
      },
      scheduleScenarioAction: (action: StepInputAction) => {
        const keyPayload = JSON.stringify(action.payload ?? {});
        const exists = this.actions.some(
          (a) =>
            a.step === action.step &&
            a.type === action.type &&
            JSON.stringify(a.payload) === keyPayload,
        );
        if (!exists) {
          this.actions.push({
            step: action.step,
            type: action.type,
            payload: { ...action.payload },
            origin: "scenario",
            executed: false,
          });
        }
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
    this.syncEnvironmentFromSetup(world, ctx);

    if (this.options.captureEvents) {
      this.wireEventHandlers(world);
    }

    this.sceneRevision += 1;

    const measurements = this.sampleAllMeasurements(ctx, 0);
    const invariants = this.evaluateAllChecks(ctx, 0, measurements);
    this.recordInvariants(invariants);
    this.latestMeasurements = measurements;
    this.latestInvariants = invariants;

    const telemetrySample = this.recordTelemetry(0, 0, measurements);
    this.captureFirstFailureIfNeeded(0, measurements, invariants);
    this.captureRewindFrameIfEnabled(0, measurements, invariants);

    return {
      step: 0,
      simTimeSec: 0,
      physicsStepMs: 0,
      measurements,
      invariants,
      telemetrySample,
    };
  }

  private syncEnvironmentFromSetup(world: World, ctx: ScenarioContext): void {
    const p = ctx.params;
    const gyMeta = ctx.getMeta<number>("gravityY");
    const gy =
      gyMeta !== undefined
        ? gyMeta
        : p.gravity !== undefined
          ? Number(p.gravity)
          : p.gravityEnabled === false
            ? 0
            : -9.81;
    const hasKrbMeta = ctx.getMeta<boolean>("hasKrb");
    const hasKrb =
      hasKrbMeta !== undefined
        ? hasKrbMeta
        : p.hasKrb !== undefined
          ? Boolean(p.hasKrb)
          : true;
    const velIters =
      p.velocityIterations !== undefined
        ? Math.round(Number(p.velocityIterations))
        : 10;
    const posIters =
      p.positionIterations !== undefined
        ? Math.round(Number(p.positionIterations))
        : 4;
    const airMeta = ctx.getMeta<{
      density: number;
      velocity: [number, number, number];
    }>("air");
    const airDensity =
      airMeta?.density ??
      (p.airDensity !== undefined ? Number(p.airDensity) : 0);
    const airVel: [number, number, number] = airMeta?.velocity ?? [
      p.windX !== undefined ? Number(p.windX) : 0,
      p.windY !== undefined ? Number(p.windY) : 0,
      p.windZ !== undefined ? Number(p.windZ) : 0,
    ];

    this.environmentState = {
      gravity: [0, gy, 0],
      hasKrb,
      velocityIterations: velIters,
      positionIterations: posIters,
      water: world.waterPlane
        ? {
            surfacePoint: { ...world.waterPlane.surfacePoint },
            normal: world.waterPlane.normal
              ? { ...world.waterPlane.normal }
              : { x: 0, y: 1, z: 0 },
            density: world.waterPlane.density ?? 1000,
            drag: world.waterPlane.drag ?? false,
            velocity: world.waterPlane.velocity
              ? { ...world.waterPlane.velocity }
              : { x: 0, y: 0, z: 0 },
          }
        : null,
      air: {
        density: airDensity,
        velocity: airVel,
      },
    };
  }

  private wireEventHandlers(world: World): void {
    const maxEvents = this.options.maxEvents ?? 500;
    world.iterateBodies((b) => {
      if (b.type === BODY_TYPES.DYNAMIC_OBJECT) {
        b.wantsEvents = true;
      }
    });

    const pushEvent = (ev: PhysicsEventRecord) => {
      if (this.events.length >= maxEvents) {
        this.events.shift();
      }
      this.events.push(ev);
    };

    const addContact = (a: number, b: number) => {
      let setA = this.activeContactSets.get(a);
      if (!setA) {
        setA = new Set();
        this.activeContactSets.set(a, setA);
      }
      setA.add(b);
      let setB = this.activeContactSets.get(b);
      if (!setB) {
        setB = new Set();
        this.activeContactSets.set(b, setB);
      }
      setB.add(a);
    };

    const removeContact = (a: number, b: number) => {
      this.activeContactSets.get(a)?.delete(b);
      this.activeContactSets.get(b)?.delete(a);
    };

    world.onCollisionStart = (idA, idB, fixtureIdA, fixtureIdB, impulse) => {
      const a = idA ?? -1;
      const b = idB ?? -1;
      if (idA !== undefined && idB !== undefined) {
        addContact(idA, idB);
      }
      pushEvent({
        step: this.currentStep + 1,
        simTimeSec: (this.currentStep + 1) * this.config.dt,
        type: "collisionStart",
        bodyIdA: a,
        bodyIdB: idB,
        fixtureIdA,
        fixtureIdB,
        impulse,
      });
    };

    world.onCollisionEnd = (idA, idB, fixtureIdA, fixtureIdB) => {
      if (idA !== undefined && idB !== undefined) {
        removeContact(idA, idB);
      }
      pushEvent({
        step: this.currentStep + 1,
        simTimeSec: (this.currentStep + 1) * this.config.dt,
        type: "collisionEnd",
        bodyIdA: idA ?? -1,
        bodyIdB: idB,
        fixtureIdA,
        fixtureIdB,
      });
    };

    world.onSleep = (idA) => {
      pushEvent({
        step: this.currentStep + 1,
        simTimeSec: (this.currentStep + 1) * this.config.dt,
        type: "sleep",
        bodyIdA: idA ?? -1,
      });
    };

    world.onWake = (idA) => {
      pushEvent({
        step: this.currentStep + 1,
        simTimeSec: (this.currentStep + 1) * this.config.dt,
        type: "wake",
        bodyIdA: idA ?? -1,
      });
    };
  }

  private pruneContactBody(bodyId: number): void {
    const partners = this.activeContactSets.get(bodyId);
    if (partners) {
      for (const other of partners) {
        this.activeContactSets.get(other)?.delete(bodyId);
      }
      this.activeContactSets.delete(bodyId);
    }
  }

  private executeScheduledActionsForStep(step: number): boolean {
    if (!this.ctx || !this.world) return false;
    let anyStructural = false;

    for (const action of this.actions) {
      if (action.step !== step || action.executed) continue;
      action.executed = true;

      const res = this.dispatcher.dispatch(this.ctx, action, {
        captureEvents: Boolean(this.options.captureEvents),
        onGravityChanged: (gx, gy, gz) => {
          this.environmentState.gravity = [gx, gy, gz];
        },
        onWaterChanged: (water) => {
          this.environmentState.water = water;
        },
        onAirChanged: (density, velocity) => {
          this.environmentState.air = { density, velocity };
        },
        onKrbChanged: (enabled) => {
          this.environmentState.hasKrb = enabled;
        },
        onSolverIterationsChanged: (vel, pos) => {
          if (vel !== undefined) this.environmentState.velocityIterations = vel;
          if (pos !== undefined) this.environmentState.positionIterations = pos;
        },
        getVisualHint: (bodyId) => this.visualHints.get(bodyId),
      });

      if (res.removedBodyId !== undefined) {
        this.pruneContactBody(res.removedBodyId);
      }

      if (!res.handled && this.scenario.applyAction) {
        this.scenario.applyAction(this.ctx, action);
        if (action.origin === "user") {
          this.referenceInvalidatedByActions = true;
          this.monitor.notifyExternalMutation();
        }
      } else if (res.mutated && action.origin === "user") {
        this.referenceInvalidatedByActions = true;
        this.monitor.notifyExternalMutation();
      }

      if (res.structural) {
        anyStructural = true;
      }
    }

    if (anyStructural) {
      this.sceneRevision += 1;
    }
    return anyStructural;
  }

  /**
   * Flushes any unexecuted actions queued for the current step immediately
   * (useful when paused so structural edits / parameter tweaks reflect immediately
   * without double-executing on the next stepOnce()).
   */
  flushCurrentStepActions(): boolean {
    if (!this.world || !this.ctx || this.disposed) return false;
    const structural = this.executeScheduledActionsForStep(this.currentStep);
    this.latestMeasurements = this.sampleAllMeasurements(
      this.ctx,
      this.currentStep,
    );
    return structural;
  }

  private sampleAllMeasurements(
    ctx: ScenarioContext,
    step: number,
  ): Record<string, number> {
    const base = this.scenario.measure(ctx, step);
    if (this.pinnedMetrics.size === 0) return base;
    const out: Record<string, number> = { ...base };
    for (const pinned of this.pinnedMetrics.values()) {
      out[pinned.key] = sampleBodyMetric(
        ctx.world,
        pinned.bodyId,
        pinned.quantity,
      );
    }
    return out;
  }

  stepOnce(): StepSnapshot {
    if (!this.world || !this.ctx || this.disposed) {
      throw new Error("ScenarioRunner is not initialized or has been disposed.");
    }

    const ctx = this.ctx;
    const world = this.world;

    this.executeScheduledActionsForStep(this.currentStep);

    const t0 = nowMs();
    world.step();
    const physicsStepMs = Math.max(0, nowMs() - t0);

    this.currentStep += 1;
    const step = this.currentStep;
    const measurements = this.sampleAllMeasurements(ctx, step);
    const invariants = this.evaluateAllChecks(ctx, step, measurements);

    this.recordInvariants(invariants);
    this.latestMeasurements = measurements;
    this.latestInvariants = invariants;

    const telemetrySample = this.recordTelemetry(
      step,
      physicsStepMs,
      measurements,
    );
    const failedNow = this.captureFirstFailureIfNeeded(
      step,
      measurements,
      invariants,
    );
    if (failedNow && this.pauseOnFirstFailure) {
      this.pausedOnFailure = true;
    }
    this.captureRewindFrameIfEnabled(step, measurements, invariants);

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
      if (
        (opts.stopOnFailure || this.pauseOnFirstFailure) &&
        snap.invariants.some((inv) => !inv.passed)
      ) {
        break;
      }
    }

    return this.getSummary(history);
  }

  enqueueAction(
    action: Omit<StepInputAction, "step"> & { step?: number },
  ): StepInputAction {
    const scheduled: InternalScheduledAction = {
      step: action.step ?? this.currentStep,
      type: action.type,
      payload: { ...action.payload },
      origin: "user",
      executed: false,
    };
    this.actions.push(scheduled);
    return {
      step: scheduled.step,
      type: scheduled.type,
      payload: { ...scheduled.payload },
    };
  }

  /**
   * Resets to step 0 with the provided action list and deterministically steps
   * forward to `targetStep`.
   */
  replayActions(actions: StepInputAction[], targetStep: number): RunSummary {
    const safeTarget = Math.max(0, Math.trunc(targetStep));
    this.actions = actions.map((a) => ({
      step: a.step,
      type: a.type,
      payload: { ...a.payload },
      origin: "user",
      executed: false,
    }));
    this.init();
    if (safeTarget > 0) {
      return this.stepMany(safeTarget);
    }
    this.flushCurrentStepActions();
    return this.getSummary();
  }

  /**
   * Deterministically replays from step 0 to `targetStep`, keeping only user
   * actions occurring before `targetStep` (or step 0 if `targetStep === 0`).
   */
  replayToStep(targetStep: number, actions?: StepInputAction[]): RunSummary {
    const safeTarget = Math.max(0, Math.trunc(targetStep));
    const sourceActions = actions ?? this.getUserActions();
    const filtered = sourceActions.filter((a) =>
      safeTarget === 0 ? a.step === 0 : a.step < safeTarget,
    );
    const prevPause = this.pauseOnFirstFailure;
    this.pauseOnFirstFailure = false;
    try {
      return this.replayActions(filtered, safeTarget);
    } finally {
      this.pauseOnFirstFailure = prevPause;
    }
  }

  // --- Opt-In Diagnostics, Pause-on-Failure & Visual Rewind ---
  setDiagnosticsEnabled(enabled: boolean): void {
    this.diagnosticsEnabled = enabled;
    this.world?.setDiagnosticsEnabled(enabled);
  }

  getDiagnosticsEnabled(): boolean {
    return this.world
      ? this.world.getDiagnosticsEnabled()
      : this.diagnosticsEnabled;
  }

  getDiagnosticsSnapshot(): DiagnosticSnapshot | null {
    if (!this.world || !this.world.getDiagnosticsEnabled()) return null;
    return {
      contacts: this.world.getDiagnosticContacts(),
      islands: this.world.getDiagnosticIslands(),
      bvhNodes: this.world.getDiagnosticBvhNodes(),
      inertiaAxes: this.world.getDiagnosticInertiaAxes(),
      aerodynamics: this.world.getDiagnosticAerodynamics(),
      buoyancy: this.world.getDiagnosticBuoyancy(),
    };
  }

  setPauseOnFirstFailure(enabled: boolean): void {
    this.pauseOnFirstFailure = enabled;
    if (!enabled) {
      this.pausedOnFailure = false;
    }
  }

  getPauseOnFirstFailure(): boolean {
    return this.pauseOnFirstFailure;
  }

  getFirstFailure(): FirstFailureRecord | null {
    if (!this.firstFailure) return null;
    return {
      step: this.firstFailure.step,
      simTimeSec: this.firstFailure.simTimeSec,
      failedChecks: this.firstFailure.failedChecks.map((c) => ({ ...c })),
      affectedBodyIds: this.firstFailure.affectedBodyIds.slice(),
      measurements: { ...this.firstFailure.measurements },
      precedingSamples: this.firstFailure.precedingSamples.slice(),
      precedingEvents: this.firstFailure.precedingEvents.slice(),
    };
  }

  isPausedOnFailure(): boolean {
    return this.pausedOnFailure;
  }

  clearPausedOnFailure(): void {
    this.pausedOnFailure = false;
  }

  getMonitorConfig(): AnomalyMonitorConfig {
    return this.monitor.getConfig();
  }

  getUserActions(): StepInputAction[] {
    return this.actions
      .filter((a) => a.origin === "user")
      .map((a) => ({
        step: a.step,
        type: a.type,
        payload: { ...a.payload },
      }));
  }

  getRewindRange(): { minStep: number; maxStep: number; count: number } {
    return this.rewindBuffer.getRange();
  }

  getRewindFrame(step: number): RewindFrame | undefined {
    return this.rewindBuffer.getByStep(step);
  }

  getQueryVisuals(): QueryVisuals | null {
    const metaVal = this.meta.get("queryVisuals");
    return (metaVal as QueryVisuals | undefined) ?? null;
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
      origin: "user",
      executed: false,
    }));
    return this.init();
  }

  dispose(): void {
    if (this.disposed) return;
    this.teardownWorld();
    this.disposed = true;
  }

  // --- Pinned Body Metrics ---
  pinBodyMetric(bodyId: number, quantity: BodyMetricQuantity): string {
    const key = `body:${bodyId}.${quantity}`;
    if (!this.pinnedMetrics.has(key)) {
      const def = BODY_METRIC_DEFS[quantity];
      this.pinnedMetrics.set(key, {
        key,
        bodyId,
        quantity,
        label: `Body #${bodyId} ${def.label}`,
        unit: def.unit,
      });
    }
    if (this.ctx) {
      const val = sampleBodyMetric(this.ctx.world, bodyId, quantity);
      this.latestMeasurements[key] = val;
      const latestSample = this.telemetry.getLatest();
      if (latestSample) {
        latestSample.measurements[key] = val;
      }
    }
    return key;
  }

  unpinBodyMetric(key: string): void {
    this.pinnedMetrics.delete(key);
    delete this.latestMeasurements[key];
  }

  getPinnedMetrics(): PinnedBodyMetric[] {
    return Array.from(this.pinnedMetrics.values()).map((p) => ({ ...p }));
  }

  // --- Inspection & Environment ---
  inspectBody(stableId: number): BodyInspectionSnapshot | null {
    if (!this.world) return null;
    return inspectBody(
      this.world,
      stableId,
      this.getActiveContactPartners(),
    );
  }

  getSceneRevision(): number {
    return this.sceneRevision;
  }

  getActiveDragLine(): DragLineState | null {
    return this.dispatcher.getActiveDragLine(this.ctx);
  }

  getEvents(): PhysicsEventRecord[] {
    return this.events.map((e) => ({ ...e }));
  }

  getActiveContactPartners(): ReadonlyMap<number, number[]> {
    const out = new Map<number, number[]>();
    for (const [id, set] of this.activeContactSets.entries()) {
      if (set.size > 0) {
        out.set(id, Array.from(set).sort((a, b) => a - b));
      }
    }
    return out;
  }

  getEnvironmentState(): EnvironmentState {
    const w = this.environmentState.water;
    return {
      gravity: [...this.environmentState.gravity],
      hasKrb: this.environmentState.hasKrb,
      velocityIterations: this.environmentState.velocityIterations,
      positionIterations: this.environmentState.positionIterations,
      water: w
        ? {
            surfacePoint: { ...w.surfacePoint },
            normal: w.normal ? { ...w.normal } : { x: 0, y: 1, z: 0 },
            density: w.density,
            drag: w.drag,
            velocity: w.velocity ? { ...w.velocity } : { x: 0, y: 0, z: 0 },
          }
        : null,
      air: {
        density: this.environmentState.air.density,
        velocity: [...this.environmentState.air.velocity],
      },
    };
  }

  isReferenceValid(): boolean {
    return this.config.referenceValid && !this.referenceInvalidatedByActions;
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
      referenceValid: this.isReferenceValid(),
      allInvariantsPassed:
        failed.length === 0 && invariants.every((inv) => inv.passed),
      finalMeasurements: { ...this.latestMeasurements },
      invariants,
      failedInvariants: failed,
      firstFailure: this.getFirstFailure(),
      telemetrySummary: this.telemetry.getSummary(),
      ...(history ? { history } : {}),
    };
  }

  private evaluateAllChecks(
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
  ): InvariantResult[] {
    const scenarioChecks = (
      this.scenario.checkInvariants?.(ctx, step, measurements) ?? []
    ).map((inv) => ({
      ...inv,
      source: inv.source ?? ("scenario" as const),
    }));
    const monitorChecks = this.monitor.evaluate(ctx, step, {
      gravity: this.environmentState.gravity,
    });
    if (monitorChecks.length === 0) return scenarioChecks;
    return [...scenarioChecks, ...monitorChecks];
  }

  private captureFirstFailureIfNeeded(
    step: number,
    measurements: Record<string, number>,
    invariants: InvariantResult[],
  ): boolean {
    const failedNow = invariants.filter((inv) => !inv.passed);
    if (failedNow.length === 0) return false;
    if (this.firstFailure === null) {
      const affected = new Set<number>();
      for (const inv of failedNow) {
        if (inv.bodyId !== undefined) affected.add(inv.bodyId);
        if (inv.affectedBodyIds) {
          for (const id of inv.affectedBodyIds) affected.add(id);
        }
      }
      const allSamples = this.telemetry.getSamples();
      const precedingSamples = allSamples.slice(
        Math.max(0, allSamples.length - 60),
      );
      const precedingEvents = this.events.slice(
        Math.max(0, this.events.length - 100),
      );
      this.firstFailure = {
        step,
        simTimeSec: step * this.config.dt,
        failedChecks: failedNow.map((c) => ({ ...c })),
        affectedBodyIds: Array.from(affected),
        measurements: { ...measurements },
        precedingSamples,
        precedingEvents,
      };
    }
    return true;
  }

  private captureRewindFrameIfEnabled(
    step: number,
    measurements: Record<string, number>,
    invariants: InvariantResult[],
  ): void {
    if (!this.world || this.rewindBuffer.getCapacity() <= 0) return;
    const diag = this.world.getDiagnosticsEnabled()
      ? this.getDiagnosticsSnapshot()
      : null;
    this.rewindBuffer.push(
      captureRewindFrame(
        this.world,
        step,
        step * this.config.dt,
        measurements,
        invariants,
        diag,
      ),
    );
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
    this.dispatcher.reset();
    this.visualHints.clear();
    this.meta.clear();
    this.activeContactSets.clear();
  }
}
