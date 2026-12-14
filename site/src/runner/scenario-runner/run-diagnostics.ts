import type { Gearbox3D } from "../../../../typescript/src/engine.js";
import type { World } from "../../../../typescript/src/world.js";
import type {
  InvariantResult,
  ResolvedScenarioConfig,
  ScenarioContext,
  ScenarioDefinition,
} from "../../scenarios/types.js";
import {
  TelemetryRecorder,
  type TelemetryRecorderConfig,
  type TelemetrySample,
  type TelemetrySummary,
} from "../../telemetry/telemetry-recorder.js";
import {
  AnomalyMonitor,
  mergeAnomalyMonitorConfig,
  type AnomalyMonitorConfig,
  type PartialAnomalyMonitorConfig,
} from "../anomaly-monitor.js";
import {
  BODY_METRIC_DEFS,
  sampleBodyMetric,
  type BodyMetricQuantity,
  type PinnedBodyMetric,
} from "../body-inspector.js";
import {
  RewindRingBuffer,
  captureRewindFrame,
  type DiagnosticSnapshot,
  type RewindFrame,
} from "../rewind-buffer.js";
import type { PhysicsEventRecord } from "./world-observers.js";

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

export interface RunDiagnosticsOptions {
  scenarioMonitors?: PartialAnomalyMonitorConfig;
  monitorOverrides?: PartialAnomalyMonitorConfig;
  telemetryConfig?: TelemetryRecorderConfig;
  historyCapacity?: number;
  enableDiagnostics?: boolean;
  pauseOnFirstFailure?: boolean;
}

export interface RecordStepOutcomeArgs {
  engine: Gearbox3D;
  world: World;
  scenario: ScenarioDefinition;
  ctx: ScenarioContext;
  step: number;
  dt: number;
  physicsStepMs: number;
  gravity: [number, number, number];
  getRecentEvents: (limit: number) => PhysicsEventRecord[];
  triggerPauseOnFailure: boolean;
}

export interface SummaryArgs {
  scenario: ScenarioDefinition;
  config: ResolvedScenarioConfig;
  currentStep: number;
  referenceValid: boolean;
  history?: StepSnapshot[];
}

export class RunDiagnostics {
  private telemetry: TelemetryRecorder;
  private monitor: AnomalyMonitor;
  private rewindBuffer: RewindRingBuffer;
  private pinnedMetrics = new Map<string, PinnedBodyMetric>();
  private latestMeasurements: Record<string, number> = {};
  private latestInvariants: InvariantResult[] = [];
  private recordedInvariants = new Map<string, InvariantResult>();
  private failedInvariants: InvariantResult[] = [];
  private diagnosticsEnabled: boolean;
  private pauseOnFirstFailure: boolean;
  private firstFailure: FirstFailureRecord | null = null;
  private pausedOnFailure = false;

  constructor(options: RunDiagnosticsOptions) {
    this.telemetry = new TelemetryRecorder(options.telemetryConfig);
    this.monitor = new AnomalyMonitor(
      mergeAnomalyMonitorConfig(
        options.scenarioMonitors,
        options.monitorOverrides,
      ),
    );
    this.rewindBuffer = new RewindRingBuffer(options.historyCapacity ?? 0);
    this.diagnosticsEnabled = Boolean(options.enableDiagnostics);
    this.pauseOnFirstFailure = Boolean(options.pauseOnFirstFailure);
  }

  resetForRun(
    scenarioMonitors?: PartialAnomalyMonitorConfig,
    monitorOverrides?: PartialAnomalyMonitorConfig,
  ): void {
    this.telemetry.reset();
    this.latestInvariants = [];
    this.recordedInvariants.clear();
    this.failedInvariants = [];
    this.firstFailure = null;
    this.pausedOnFailure = false;
    this.monitor.setConfig(
      mergeAnomalyMonitorConfig(scenarioMonitors, monitorOverrides),
    );
    this.monitor.reset();
    this.rewindBuffer.clear();
  }

  notifyExternalMutation(): void {
    this.monitor.notifyExternalMutation();
  }

  sampleAllMeasurements(
    scenario: ScenarioDefinition,
    ctx: ScenarioContext,
    step: number,
  ): Record<string, number> {
    const base = scenario.measure(ctx, step);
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

  refreshLatestMeasurements(
    scenario: ScenarioDefinition,
    ctx: ScenarioContext,
    step: number,
  ): void {
    this.latestMeasurements = this.sampleAllMeasurements(scenario, ctx, step);
  }

  recordStepOutcome(args: RecordStepOutcomeArgs): StepSnapshot {
    const {
      engine,
      world,
      scenario,
      ctx,
      step,
      dt,
      physicsStepMs,
      gravity,
      getRecentEvents,
      triggerPauseOnFailure,
    } = args;

    const measurements = this.sampleAllMeasurements(scenario, ctx, step);
    const invariants = this.evaluateAllChecks(
      scenario,
      ctx,
      step,
      measurements,
      gravity,
    );

    this.recordInvariants(invariants);
    this.latestMeasurements = measurements;
    this.latestInvariants = invariants;

    const telemetrySample = this.recordTelemetry(
      engine,
      world,
      step,
      dt,
      physicsStepMs,
      measurements,
    );
    const failedNow = this.captureFirstFailureIfNeeded(
      step,
      dt,
      measurements,
      invariants,
      getRecentEvents,
    );
    if (triggerPauseOnFailure && failedNow && this.pauseOnFirstFailure) {
      this.pausedOnFailure = true;
    }
    this.captureRewindFrameIfEnabled(world, step, dt, measurements, invariants);

    return {
      step,
      simTimeSec: step * dt,
      physicsStepMs,
      measurements,
      invariants,
      telemetrySample,
    };
  }

  // --- Pinned Body Metrics ---
  pinBodyMetric(
    ctx: ScenarioContext | null,
    bodyId: number,
    quantity: BodyMetricQuantity,
  ): string {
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
    if (ctx) {
      const val = sampleBodyMetric(ctx.world, bodyId, quantity);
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

  // --- Diagnostics, Failure & Rewind ---
  setDiagnosticsEnabled(world: World | null, enabled: boolean): void {
    this.diagnosticsEnabled = enabled;
    world?.setDiagnosticsEnabled(enabled);
  }

  getDiagnosticsEnabled(world: World | null): boolean {
    return world ? world.getDiagnosticsEnabled() : this.diagnosticsEnabled;
  }

  getDiagnosticsSnapshot(world: World | null): DiagnosticSnapshot | null {
    if (!world || !world.getDiagnosticsEnabled()) return null;
    return {
      contacts: world.getDiagnosticContacts(),
      islands: world.getDiagnosticIslands(),
      bvhNodes: world.getDiagnosticBvhNodes(),
      inertiaAxes: world.getDiagnosticInertiaAxes(),
      aerodynamics: world.getDiagnosticAerodynamics(),
      buoyancy: world.getDiagnosticBuoyancy(),
    };
  }

  setPauseOnFirstFailure(enabled: boolean): void {
    this.pauseOnFirstFailure = enabled;
    if (!enabled) {
      this.pausedOnFailure = false;
    }
  }

  setPauseOnFirstFailureRaw(enabled: boolean): void {
    this.pauseOnFirstFailure = enabled;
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

  getRewindRange(): { minStep: number; maxStep: number; count: number } {
    return this.rewindBuffer.getRange();
  }

  getRewindFrame(step: number): RewindFrame | undefined {
    return this.rewindBuffer.getByStep(step);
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

  getBodyStates(world: World | null): BodyStateSnapshot[] {
    if (!world) return [];
    const out: BodyStateSnapshot[] = [];
    world.iterateBodies((b) => {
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

  getSummary(args: SummaryArgs): RunSummary {
    const { scenario, config, currentStep, referenceValid, history } = args;
    const invariants = this.getAllInvariants();
    const failed = this.failedInvariants.slice();
    return {
      scenarioId: scenario.id,
      revision: scenario.revision,
      presetId: config.presetId,
      seed: config.seed,
      dt: config.dt,
      steps: currentStep,
      referenceValid,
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
    scenario: ScenarioDefinition,
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
    gravity: [number, number, number],
  ): InvariantResult[] {
    const scenarioChecks = (
      scenario.checkInvariants?.(ctx, step, measurements) ?? []
    ).map((inv) => ({
      ...inv,
      source: inv.source ?? ("scenario" as const),
    }));
    const monitorChecks = this.monitor.evaluate(ctx, step, { gravity });
    if (monitorChecks.length === 0) return scenarioChecks;
    return [...scenarioChecks, ...monitorChecks];
  }

  private captureFirstFailureIfNeeded(
    step: number,
    dt: number,
    measurements: Record<string, number>,
    invariants: InvariantResult[],
    getRecentEvents: (limit: number) => PhysicsEventRecord[],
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
      const precedingEvents = getRecentEvents(100);
      this.firstFailure = {
        step,
        simTimeSec: step * dt,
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
    world: World,
    step: number,
    dt: number,
    measurements: Record<string, number>,
    invariants: InvariantResult[],
  ): void {
    if (this.rewindBuffer.getCapacity() <= 0) return;
    const diag = world.getDiagnosticsEnabled()
      ? this.getDiagnosticsSnapshot(world)
      : null;
    this.rewindBuffer.push(
      captureRewindFrame(
        world,
        step,
        step * dt,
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
    engine: Gearbox3D,
    world: World,
    step: number,
    dt: number,
    physicsStepMs: number,
    measurements: Record<string, number>,
  ): TelemetrySample {
    let sleepingCount = 0;
    world.iterateBodies((b) => {
      if (b.isSleeping) sleepingCount++;
    });

    return this.telemetry.recordStep({
      step,
      simTimeSec: step * dt,
      physicsStepMs,
      wasmHeapBytes: engine.getWasmMemory(),
      worldEstimatedBytes: world.getMemoryUsage(),
      bodyCount: world.getBodyCount(),
      fixtureCount: world.getFixtureCount(),
      sleepingCount,
      measurements,
    });
  }
}
