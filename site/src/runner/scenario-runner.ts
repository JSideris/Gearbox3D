import type { Gearbox3D } from "../../../typescript/src/engine.js";
import type { World } from "../../../typescript/src/world.js";
import type { QueryVisuals } from "../renderer/types.js";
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
import type {
  TelemetryRecorder,
  TelemetryRecorderConfig,
} from "../telemetry/telemetry-recorder.js";
import type { DragLineState } from "./action-dispatcher.js";
import type {
  AnomalyMonitorConfig,
  PartialAnomalyMonitorConfig,
} from "./anomaly-monitor.js";
import {
  inspectBody,
  type BodyInspectionSnapshot,
  type BodyMetricQuantity,
  type PinnedBodyMetric,
} from "./body-inspector.js";
import type { DiagnosticSnapshot, RewindFrame } from "./rewind-buffer.js";
import { ActionSchedule } from "./scenario-runner/action-schedule.js";
import {
  RunDiagnostics,
  type BodyStateSnapshot,
  type FirstFailureRecord,
  type RunSummary,
  type StepSnapshot,
} from "./scenario-runner/run-diagnostics.js";
import {
  WorldObservers,
  type EnvironmentState,
  type PhysicsEventRecord,
} from "./scenario-runner/world-observers.js";

export type {
  BodyStateSnapshot,
  EnvironmentState,
  FirstFailureRecord,
  PhysicsEventRecord,
  RunSummary,
  StepSnapshot,
};

export interface WorldSolverOverrides {
  hasKrb?: boolean;
  velocityIterations?: number;
  positionIterations?: number;
  velocitySubSteps?: number;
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
  worldOverrides?: WorldSolverOverrides;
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
  private visualHints = new Map<number, VisualHint>();
  private meta = new Map<string, unknown>();
  private currentStep = 0;
  private disposed = false;

  private readonly observers = new WorldObservers();
  private readonly schedule: ActionSchedule;
  private readonly diagnostics: RunDiagnostics;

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
    this.schedule = new ActionSchedule(options.actions);
    this.diagnostics = new RunDiagnostics({
      scenarioMonitors: scenario.monitors,
      monitorOverrides: options.monitorOverrides,
      telemetryConfig: options.telemetryConfig,
      historyCapacity: options.historyCapacity,
      enableDiagnostics: options.enableDiagnostics,
      pauseOnFirstFailure: options.pauseOnFirstFailure,
    });
  }

  init(): StepSnapshot {
    if (this.world) {
      this.teardownWorld();
    }
    this.disposed = false;
    this.config = resolveScenarioConfig(this.scenario.id, this.options);
    this.rng = createSeededRng(this.config.seed);
    this.visualHints.clear();
    this.meta.clear();
    this.currentStep = 0;

    this.observers.resetEventsAndContacts();
    this.schedule.prepareForInit();
    this.diagnostics.resetForRun(
      this.scenario.monitors,
      this.options.monitorOverrides,
    );

    const world = this.engine.createWorld();
    world.setTimeStep(this.config.dt);
    if (this.diagnostics.getDiagnosticsEnabled(null)) {
      world.setDiagnosticsEnabled(true);
    }
    this.world = world;

    const ctx: ScenarioContext = {
      preset: this.config.preset,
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
        this.schedule.scheduleScenarioAction(action);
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

    const wo = this.options.worldOverrides;
    if (wo) {
      if (wo.hasKrb !== undefined) {
        world.setHasKrb(wo.hasKrb);
        ctx.setMeta("hasKrb", wo.hasKrb);
      }
      if (wo.velocityIterations !== undefined) {
        const vel = Math.max(1, Math.round(wo.velocityIterations));
        world.setVelocityIterations(vel);
        ctx.setMeta("velocityIterations", vel);
      }
      if (wo.positionIterations !== undefined) {
        const pos = Math.max(0, Math.round(wo.positionIterations));
        world.setPositionIterations(pos);
        ctx.setMeta("positionIterations", pos);
      }
      if (wo.velocitySubSteps !== undefined) {
        const sub = Math.max(1, Math.round(wo.velocitySubSteps));
        world.setVelocitySubSteps(sub);
        ctx.setMeta("velocitySubSteps", sub);
      }
    }

    this.observers.syncEnvironmentFromSetup(world, ctx);

    if (this.options.captureEvents) {
      this.observers.wireEventHandlers(world, {
        maxEvents: this.options.maxEvents,
        getCurrentStep: () => this.currentStep,
        getDt: () => this.config.dt,
      });
    }

    this.schedule.bumpSceneRevision();

    return this.diagnostics.recordStepOutcome({
      engine: this.engine,
      world,
      scenario: this.scenario,
      ctx,
      step: 0,
      dt: this.config.dt,
      physicsStepMs: 0,
      gravity: this.observers.getGravity(),
      getRecentEvents: (limit) => this.observers.getRecentEvents(limit),
      triggerPauseOnFailure: false,
    });
  }

  private executeScheduledActionsForStep(step: number): boolean {
    if (!this.ctx || !this.world) return false;
    return this.schedule.executeForStep(this.ctx, step, {
      captureEvents: Boolean(this.options.captureEvents),
      envHooks: this.observers.createActionEnvironmentHooks(),
      getVisualHint: (bodyId) => this.visualHints.get(bodyId),
      onBodyRemoved: (bodyId) => this.observers.pruneContactBody(bodyId),
      applyScenarioAction: this.scenario.applyAction
        ? (ctx, action) => this.scenario.applyAction!(ctx, action)
        : undefined,
      onUserMutation: () => this.diagnostics.notifyExternalMutation(),
    });
  }

  /**
   * Flushes any unexecuted actions queued for the current step immediately
   * (useful when paused so structural edits / parameter tweaks reflect immediately
   * without double-executing on the next stepOnce()).
   */
  flushCurrentStepActions(): boolean {
    if (!this.world || !this.ctx || this.disposed) return false;
    const structural = this.executeScheduledActionsForStep(this.currentStep);
    this.diagnostics.refreshLatestMeasurements(
      this.scenario,
      this.ctx,
      this.currentStep,
    );
    return structural;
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

    return this.diagnostics.recordStepOutcome({
      engine: this.engine,
      world,
      scenario: this.scenario,
      ctx,
      step: this.currentStep,
      dt: this.config.dt,
      physicsStepMs,
      gravity: this.observers.getGravity(),
      getRecentEvents: (limit) => this.observers.getRecentEvents(limit),
      triggerPauseOnFailure: true,
    });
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
        (opts.stopOnFailure || this.diagnostics.getPauseOnFirstFailure()) &&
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
    return this.schedule.enqueueUserAction(action, this.currentStep);
  }

  /**
   * Resets to step 0 with the provided action list and deterministically steps
   * forward to `targetStep`.
   */
  replayActions(actions: StepInputAction[], targetStep: number): RunSummary {
    const safeTarget = Math.max(0, Math.trunc(targetStep));
    this.schedule.replaceUserActions(actions);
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
    const { safeTarget, actions: filtered } =
      this.schedule.filterActionsForReplayToStep(targetStep, actions);
    const prevPause = this.diagnostics.getPauseOnFirstFailure();
    this.diagnostics.setPauseOnFirstFailureRaw(false);
    try {
      return this.replayActions(filtered, safeTarget);
    } finally {
      this.diagnostics.setPauseOnFirstFailureRaw(prevPause);
    }
  }

  // --- Opt-In Diagnostics, Pause-on-Failure & Visual Rewind ---
  setDiagnosticsEnabled(enabled: boolean): void {
    this.diagnostics.setDiagnosticsEnabled(this.world, enabled);
  }

  getDiagnosticsEnabled(): boolean {
    return this.diagnostics.getDiagnosticsEnabled(this.world);
  }

  getDiagnosticsSnapshot(): DiagnosticSnapshot | null {
    return this.diagnostics.getDiagnosticsSnapshot(this.world);
  }

  setPauseOnFirstFailure(enabled: boolean): void {
    this.diagnostics.setPauseOnFirstFailure(enabled);
  }

  getPauseOnFirstFailure(): boolean {
    return this.diagnostics.getPauseOnFirstFailure();
  }

  getFirstFailure(): FirstFailureRecord | null {
    return this.diagnostics.getFirstFailure();
  }

  isPausedOnFailure(): boolean {
    return this.diagnostics.isPausedOnFailure();
  }

  clearPausedOnFailure(): void {
    this.diagnostics.clearPausedOnFailure();
  }

  getMonitorConfig(): AnomalyMonitorConfig {
    return this.diagnostics.getMonitorConfig();
  }

  getUserActions(): StepInputAction[] {
    return this.schedule.getUserActions();
  }

  getRewindRange(): { minStep: number; maxStep: number; count: number } {
    return this.diagnostics.getRewindRange();
  }

  getRewindFrame(step: number): RewindFrame | undefined {
    return this.diagnostics.getRewindFrame(step);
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
    this.schedule.replaceUserActions(this.options.actions ?? []);
    return this.init();
  }

  dispose(): void {
    if (this.disposed) return;
    this.teardownWorld();
    this.disposed = true;
  }

  // --- Pinned Body Metrics ---
  pinBodyMetric(bodyId: number, quantity: BodyMetricQuantity): string {
    return this.diagnostics.pinBodyMetric(this.ctx, bodyId, quantity);
  }

  unpinBodyMetric(key: string): void {
    this.diagnostics.unpinBodyMetric(key);
  }

  getPinnedMetrics(): PinnedBodyMetric[] {
    return this.diagnostics.getPinnedMetrics();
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
    return this.schedule.getSceneRevision();
  }

  getActiveDragLine(): DragLineState | null {
    return this.schedule.getActiveDragLine(this.ctx);
  }

  getEvents(): PhysicsEventRecord[] {
    return this.observers.getEvents();
  }

  getActiveContactPartners(): ReadonlyMap<number, number[]> {
    return this.observers.getActiveContactPartners();
  }

  getEnvironmentState(): EnvironmentState {
    return this.observers.getEnvironmentState();
  }

  isReferenceValid(): boolean {
    return (
      this.config.referenceValid && !this.schedule.isReferenceInvalidated()
    );
  }

  getScenario(): ScenarioDefinition {
    return this.scenario;
  }

  getConfig(): ResolvedScenarioConfig {
    return this.config;
  }

  getWorldOverrides(): WorldSolverOverrides | undefined {
    return this.options.worldOverrides
      ? { ...this.options.worldOverrides }
      : undefined;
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
    return this.diagnostics.getTelemetry();
  }

  getLatestMeasurements(): Record<string, number> {
    return this.diagnostics.getLatestMeasurements();
  }

  getLatestInvariants(): InvariantResult[] {
    return this.diagnostics.getLatestInvariants();
  }

  getAllInvariants(): InvariantResult[] {
    return this.diagnostics.getAllInvariants();
  }

  getActions(): StepInputAction[] {
    return this.schedule.getActions();
  }

  getBodyStates(): BodyStateSnapshot[] {
    return this.diagnostics.getBodyStates(this.world);
  }

  getSummary(history?: StepSnapshot[]): RunSummary {
    return this.diagnostics.getSummary({
      scenario: this.scenario,
      config: this.config,
      currentStep: this.currentStep,
      referenceValid: this.isReferenceValid(),
      history,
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
    this.schedule.resetDispatcher();
    this.visualHints.clear();
    this.meta.clear();
    this.observers.clearContacts();
  }
}
