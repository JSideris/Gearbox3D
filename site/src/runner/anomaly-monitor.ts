import { BODY_TYPES } from "../../../typescript/src/constants.js";
import type {
  DiagnosticContactPoint,
  Vec3Like,
} from "../../../typescript/src/types.js";
import { computeMechanicalEnergy } from "../scenarios/metrics.js";
import type { InvariantResult, ScenarioContext } from "../scenarios/types.js";

export interface ObservationWindow {
  mode: "every-step" | "at-step" | "after-step";
  startStep?: number;
  endStep?: number;
  step?: number;
}

export interface NonFiniteMonitorConfig {
  enabled: boolean;
}

export interface EscapeMonitorConfig {
  enabled: boolean;
  maxDistanceM: number;
  minYM: number;
  maxYM: number;
  window?: ObservationWindow;
}

export interface VelocityMonitorConfig {
  enabled: boolean;
  maxLinearSpeedMps: number;
  maxAngularSpeedRadS: number;
  window?: ObservationWindow;
}

export interface PenetrationMonitorConfig {
  enabled: boolean;
  maxDepthM: number;
  window?: ObservationWindow;
}

export interface JointErrorMonitorConfig {
  enabled: boolean;
  maxAnchorGapM: number;
  maxLimitOvershoot?: number;
  window?: ObservationWindow;
}

export interface EnergyMonitorConfig {
  enabled: boolean;
  maxGainRatio: number;
  maxGainAbsJ?: number;
  baselineStep?: number;
  disableOnUserMutation?: boolean;
  window?: ObservationWindow;
}

export interface WakeMonitorConfig {
  enabled: boolean;
  triggerStep?: number;
  watchedSleeperIds?: number[];
  mustStayAsleepWindow?: [number, number];
  expectedWakeIds?: number[];
  maxWakeLatencySteps?: number;
}

export interface AnomalyMonitorConfig {
  nonFinite: NonFiniteMonitorConfig;
  escape: EscapeMonitorConfig;
  velocity: VelocityMonitorConfig;
  penetration: PenetrationMonitorConfig;
  jointError: JointErrorMonitorConfig;
  energy: EnergyMonitorConfig;
  wake: WakeMonitorConfig;
}

export type PartialAnomalyMonitorConfig = {
  nonFinite?: Partial<NonFiniteMonitorConfig>;
  escape?: Partial<EscapeMonitorConfig>;
  velocity?: Partial<VelocityMonitorConfig>;
  penetration?: Partial<PenetrationMonitorConfig>;
  jointError?: Partial<JointErrorMonitorConfig>;
  energy?: Partial<EnergyMonitorConfig>;
  wake?: Partial<WakeMonitorConfig>;
};

export const DEFAULT_ANOMALY_MONITOR_CONFIG: AnomalyMonitorConfig = {
  nonFinite: { enabled: true },
  escape: {
    enabled: true,
    maxDistanceM: 250,
    minYM: -50,
    maxYM: 250,
  },
  velocity: {
    enabled: true,
    maxLinearSpeedMps: 200,
    maxAngularSpeedRadS: 80,
  },
  penetration: {
    enabled: true,
    maxDepthM: 0.25,
  },
  jointError: {
    enabled: true,
    maxAnchorGapM: 0.25,
    maxLimitOvershoot: 0.2,
  },
  energy: {
    enabled: false,
    maxGainRatio: 1.05,
    maxGainAbsJ: 0.25,
    baselineStep: 0,
    disableOnUserMutation: true,
  },
  wake: {
    enabled: false,
  },
};

export function mergeAnomalyMonitorConfig(
  scenarioConfig?: PartialAnomalyMonitorConfig,
  overrides?: PartialAnomalyMonitorConfig,
): AnomalyMonitorConfig {
  const base = DEFAULT_ANOMALY_MONITOR_CONFIG;
  return {
    nonFinite: {
      ...base.nonFinite,
      ...scenarioConfig?.nonFinite,
      ...overrides?.nonFinite,
    },
    escape: {
      ...base.escape,
      ...scenarioConfig?.escape,
      ...overrides?.escape,
    },
    velocity: {
      ...base.velocity,
      ...scenarioConfig?.velocity,
      ...overrides?.velocity,
    },
    penetration: {
      ...base.penetration,
      ...scenarioConfig?.penetration,
      ...overrides?.penetration,
    },
    jointError: {
      ...base.jointError,
      ...scenarioConfig?.jointError,
      ...overrides?.jointError,
    },
    energy: {
      ...base.energy,
      ...scenarioConfig?.energy,
      ...overrides?.energy,
    },
    wake: {
      ...base.wake,
      ...scenarioConfig?.wake,
      ...overrides?.wake,
    },
  };
}

function isStepInWindow(step: number, win?: ObservationWindow): boolean {
  if (!win) return true;
  if (win.mode === "at-step") {
    return step === (win.step ?? 0);
  }
  if (win.mode === "after-step") {
    const start = win.startStep ?? win.step ?? 0;
    if (step < start) return false;
    if (win.endStep !== undefined && step > win.endStep) return false;
    return true;
  }
  if (win.startStep !== undefined && step < win.startStep) return false;
  if (win.endStep !== undefined && step > win.endStep) return false;
  return true;
}

function formatWindow(win?: ObservationWindow): string {
  if (!win) return "every-step";
  if (win.mode === "at-step") return `at-step:${win.step ?? 0}`;
  if (win.mode === "after-step") {
    const s = win.startStep ?? win.step ?? 0;
    return win.endStep !== undefined ? `steps:${s}..${win.endStep}` : `after-step:${s}`;
  }
  if (win.startStep !== undefined || win.endStep !== undefined) {
    return `steps:${win.startStep ?? 0}..${win.endStep ?? "∞"}`;
  }
  return "every-step";
}

function rotateVec(
  q: { x: number; y: number; z: number; w: number },
  v: Vec3Like,
): Vec3Like {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
}

export interface MonitorEvalContext {
  gravity: [number, number, number];
  contacts?: DiagnosticContactPoint[] | null;
}

export class AnomalyMonitor {
  private config: AnomalyMonitorConfig;
  private energyBaselineJ: number | null = null;
  private energyDisabledByMutation = false;
  private wokenSteps = new Map<number, number>();

  constructor(config?: AnomalyMonitorConfig) {
    this.config = config
      ? mergeAnomalyMonitorConfig(config)
      : mergeAnomalyMonitorConfig();
  }

  setConfig(config: AnomalyMonitorConfig): void {
    this.config = mergeAnomalyMonitorConfig(config);
  }

  getConfig(): AnomalyMonitorConfig {
    return mergeAnomalyMonitorConfig(this.config);
  }

  reset(): void {
    this.energyBaselineJ = null;
    this.energyDisabledByMutation = false;
    this.wokenSteps.clear();
  }

  notifyExternalMutation(): void {
    if (this.config.energy.disableOnUserMutation !== false) {
      this.energyDisabledByMutation = true;
    }
  }

  evaluate(
    ctx: ScenarioContext,
    step: number,
    evalCtx: MonitorEvalContext,
  ): InvariantResult[] {
    const results: InvariantResult[] = [];
    const world = ctx.world;

    // 1. Non-finite pose/velocity check (13 floats/body)
    if (this.config.nonFinite.enabled) {
      const affected: number[] = [];
      world.iterateBodies((b) => {
        const ok =
          Number.isFinite(b.x) &&
          Number.isFinite(b.y) &&
          Number.isFinite(b.z) &&
          Number.isFinite(b.qx) &&
          Number.isFinite(b.qy) &&
          Number.isFinite(b.qz) &&
          Number.isFinite(b.qw) &&
          Number.isFinite(b.vx) &&
          Number.isFinite(b.vy) &&
          Number.isFinite(b.vz) &&
          Number.isFinite(b.wx) &&
          Number.isFinite(b.wy) &&
          Number.isFinite(b.wz);
        if (!ok) affected.push(b.id ?? b.internalId);
      });
      if (affected.length > 0) {
        results.push({
          id: "monitor-non-finite",
          label: "Monitor: Finite body state",
          passed: false,
          step,
          observed: affected.length,
          expected: "0 non-finite bodies",
          bodyId: affected[0],
          affectedBodyIds: affected,
          threshold: 0,
          source: "monitor",
          window: "every-step",
          message: `Non-finite pose or velocity detected on body #${affected[0]}.`,
        });
      }
    }

    // 2. Escape / bounds check
    if (
      this.config.escape.enabled &&
      isStepInWindow(step, this.config.escape.window)
    ) {
      const { maxDistanceM, minYM, maxYM } = this.config.escape;
      const affected: number[] = [];
      let worstDist = 0;
      let worstY = 0;
      let yViolated = false;

      world.iterateBodies((b) => {
        if (b.type === BODY_TYPES.FIXED_OBJECT) return;
        const dist = Math.hypot(b.x, b.y, b.z);
        if (dist > worstDist) worstDist = dist;
        const outOfBounds = dist > maxDistanceM || b.y < minYM || b.y > maxYM;
        if (outOfBounds) {
          affected.push(b.id ?? b.internalId);
          if (b.y < minYM || b.y > maxYM) {
            yViolated = true;
            worstY = b.y;
          }
        }
      });

      if (affected.length > 0) {
        results.push({
          id: "monitor-escape",
          label: "Monitor: Body bounds / escape",
          passed: false,
          step,
          observed: yViolated ? worstY : worstDist,
          expected: yViolated
            ? `y in [${minYM}, ${maxYM}] m`
            : `|p| <= ${maxDistanceM} m`,
          unit: "m",
          bodyId: affected[0],
          affectedBodyIds: affected,
          threshold: yViolated ? (worstY < minYM ? minYM : maxYM) : maxDistanceM,
          source: "monitor",
          window: formatWindow(this.config.escape.window),
          message: `Body #${affected[0]} escaped bounds (dist=${worstDist.toFixed(2)} m, y=${worstY.toFixed(2)} m).`,
        });
      }
    }

    // 3. Velocity explosion check
    if (
      this.config.velocity.enabled &&
      isStepInWindow(step, this.config.velocity.window)
    ) {
      const { maxLinearSpeedMps, maxAngularSpeedRadS } = this.config.velocity;
      const affected: number[] = [];
      let maxLin = 0;
      let maxAng = 0;
      let angViolated = false;

      world.iterateBodies((b) => {
        if (b.type === BODY_TYPES.FIXED_OBJECT) return;
        const lin = Math.hypot(b.vx, b.vy, b.vz);
        const ang = Math.hypot(b.wx, b.wy, b.wz);
        if (lin > maxLin) maxLin = lin;
        if (ang > maxAng) maxAng = ang;
        if (lin > maxLinearSpeedMps || ang > maxAngularSpeedRadS) {
          affected.push(b.id ?? b.internalId);
          if (ang > maxAngularSpeedRadS && lin <= maxLinearSpeedMps) {
            angViolated = true;
          }
        }
      });

      if (affected.length > 0) {
        results.push({
          id: "monitor-velocity",
          label: "Monitor: Velocity cap",
          passed: false,
          step,
          observed: angViolated ? maxAng : maxLin,
          expected: angViolated
            ? `|ω| <= ${maxAngularSpeedRadS} rad/s`
            : `|v| <= ${maxLinearSpeedMps} m/s`,
          unit: angViolated ? "rad/s" : "m/s",
          bodyId: affected[0],
          affectedBodyIds: affected,
          threshold: angViolated ? maxAngularSpeedRadS : maxLinearSpeedMps,
          source: "monitor",
          window: formatWindow(this.config.velocity.window),
          message: `Velocity cap exceeded on body #${affected[0]} (|v|=${maxLin.toFixed(2)} m/s, |ω|=${maxAng.toFixed(2)} rad/s).`,
        });
      }
    }

    // 4. Deep contact penetration check (only active when engine diagnostics are enabled)
    if (
      this.config.penetration.enabled &&
      world.getDiagnosticsEnabled() &&
      isStepInWindow(step, this.config.penetration.window)
    ) {
      const contacts = evalCtx.contacts ?? world.getDiagnosticContacts();
      const maxDepthM = this.config.penetration.maxDepthM;
      let worstDepth = 0;
      const affected = new Set<number>();
      for (let i = 0; i < contacts.length; i++) {
        const c = contacts[i];
        if (c.depth > worstDepth) worstDepth = c.depth;
        if (c.depth > maxDepthM) {
          affected.add(c.bodyIdA);
          affected.add(c.bodyIdB);
        }
      }
      if (affected.size > 0) {
        const affectedArr = Array.from(affected);
        results.push({
          id: "monitor-penetration",
          label: "Monitor: Contact penetration",
          passed: false,
          step,
          observed: worstDepth,
          expected: `<= ${maxDepthM} m`,
          unit: "m",
          bodyId: affectedArr[0],
          affectedBodyIds: affectedArr,
          threshold: maxDepthM,
          source: "monitor",
          window: formatWindow(this.config.penetration.window),
          message: `Deep penetration ${worstDepth.toFixed(4)} m > ${maxDepthM} m.`,
        });
      }
    }

    // 5. Joint anchor gap & limit overshoot check (structural/duck-typed; excludes soft springs & gears)
    if (
      this.config.jointError.enabled &&
      step > 0 &&
      isStepInWindow(step, this.config.jointError.window)
    ) {
      const maxGap = this.config.jointError.maxAnchorGapM;
      const maxOvershoot = this.config.jointError.maxLimitOvershoot ?? 0.2;
      let worstGap = 0;
      let worstOvershoot = 0;
      const affected = new Set<number>();

      for (const key of Object.keys(world.jointsByInternalId)) {
        const j = world.jointsByInternalId[Number(key)] as any;
        if (!j || !j.bodyA || !j.bodyB) continue;

        // Skip soft springs (compliance is physical) and gear couplings
        if ("frequencyHz" in j && "dampingRatio" in j) continue;
        if ("joint1" in j && "joint2" in j) continue;

        const idA = j.bodyA.id ?? j.bodyA.internalId;
        const idB = j.bodyB.id ?? j.bodyB.internalId;

        if (typeof j.getJointTranslation === "function") {
          // Slider joint: perpendicular deviation from slide axis + limit check
          if (j.anchorA && j.anchorB && j.axisA) {
            const wa = j.bodyA.localToWorld(j.anchorA);
            const wb = j.bodyB.localToWorld(j.anchorB);
            const worldAxis = rotateVec(j.bodyA.orientation, j.axisA);
            const axisLen = Math.hypot(worldAxis.x, worldAxis.y, worldAxis.z);
            if (axisLen > 1e-6) {
              const ux = worldAxis.x / axisLen;
              const uy = worldAxis.y / axisLen;
              const uz = worldAxis.z / axisLen;
              const dx = wb.x - wa.x;
              const dy = wb.y - wa.y;
              const dz = wb.z - wa.z;
              const proj = dx * ux + dy * uy + dz * uz;
              const perp = Math.hypot(
                dx - proj * ux,
                dy - proj * uy,
                dz - proj * uz,
              );
              if (perp > worstGap) worstGap = perp;
              if (perp > maxGap) {
                affected.add(idA);
                affected.add(idB);
              }
            }
          }
          if (j.limitEnabled) {
            const tr = j.getJointTranslation();
            const over = Math.max(
              0,
              j.lowerLimit - tr,
              tr - j.upperLimit,
            );
            if (over > worstOvershoot) worstOvershoot = over;
            if (over > maxOvershoot) {
              affected.add(idA);
              affected.add(idB);
            }
          }
          continue;
        }

        if ("length" in j && j.anchorA && j.anchorB) {
          const wa = j.bodyA.localToWorld(j.anchorA);
          const wb = j.bodyB.localToWorld(j.anchorB);
          const dist = Math.hypot(wb.x - wa.x, wb.y - wa.y, wb.z - wa.z);
          const err = Math.abs(dist - Number(j.length));
          if (err > worstGap) worstGap = err;
          if (err > maxGap) {
            affected.add(idA);
            affected.add(idB);
          }
          continue;
        }

        if (j.anchorA && j.anchorB) {
          // Rigid bilateral hinge or ball-socket joint
          const wa = j.bodyA.localToWorld(j.anchorA);
          const wb = j.bodyB.localToWorld(j.anchorB);
          const gap = Math.hypot(wb.x - wa.x, wb.y - wa.y, wb.z - wa.z);
          if (gap > worstGap) worstGap = gap;
          if (gap > maxGap) {
            affected.add(idA);
            affected.add(idB);
          }
        }

        if (typeof j.getJointAngle === "function" && j.limitEnabled) {
          const ang = j.getJointAngle();
          const over = Math.max(0, j.lowerLimit - ang, ang - j.upperLimit);
          if (over > worstOvershoot) worstOvershoot = over;
          if (over > maxOvershoot) {
            affected.add(idA);
            affected.add(idB);
          }
        }
      }

      if (affected.size > 0) {
        const affectedArr = Array.from(affected);
        const isLimit = worstOvershoot > maxOvershoot && worstGap <= maxGap;
        results.push({
          id: "monitor-joint-error",
          label: "Monitor: Joint constraint error",
          passed: false,
          step,
          observed: isLimit ? worstOvershoot : worstGap,
          expected: isLimit
            ? `overshoot <= ${maxOvershoot}`
            : `anchor gap <= ${maxGap} m`,
          unit: isLimit ? "rad/m" : "m",
          bodyId: affectedArr[0],
          affectedBodyIds: affectedArr,
          threshold: isLimit ? maxOvershoot : maxGap,
          source: "monitor",
          window: formatWindow(this.config.jointError.window),
          message: `Joint constraint error exceeded threshold (gap=${worstGap.toFixed(4)} m, limitOvershoot=${worstOvershoot.toFixed(4)}).`,
        });
      }
    }

    // 6. Energy conservation monitor (opt-in for conservative scenes)
    if (
      this.config.energy.enabled &&
      !this.energyDisabledByMutation &&
      isStepInWindow(step, this.config.energy.window)
    ) {
      const gMag = Math.hypot(
        evalCtx.gravity[0],
        evalCtx.gravity[1],
        evalCtx.gravity[2],
      );
      const baselineStep = this.config.energy.baselineStep ?? 0;
      if (step === baselineStep || (this.energyBaselineJ === null && step > baselineStep)) {
        this.energyBaselineJ = computeMechanicalEnergy(world, gMag);
      } else if (this.energyBaselineJ !== null) {
        const eNow = computeMechanicalEnergy(world, gMag);
        const baseE = this.energyBaselineJ;
        const maxGainRatio = this.config.energy.maxGainRatio;
        const maxGainAbsJ = this.config.energy.maxGainAbsJ ?? 0.25;
        const allowed =
          baseE > 1e-6
            ? Math.max(baseE * maxGainRatio, baseE + maxGainAbsJ)
            : maxGainAbsJ;
        if (eNow > allowed) {
          const ratio = baseE > 1e-6 ? eNow / baseE : eNow;
          results.push({
            id: "monitor-energy",
            label: "Monitor: Mechanical energy conservation",
            passed: false,
            step,
            observed: ratio,
            expected: `<= ${maxGainRatio.toFixed(3)}× E0`,
            unit: "ratio",
            threshold: maxGainRatio,
            source: "monitor",
            window: formatWindow(this.config.energy.window),
            message: `Mechanical energy grew from ${baseE.toFixed(3)} J to ${eNow.toFixed(3)} J (ratio ${ratio.toFixed(4)}).`,
          });
        }
      }
    }

    // 7. Sleep / wake isolation monitor (opt-in)
    if (this.config.wake.enabled) {
      const wakeCfg = this.config.wake;
      if (
        wakeCfg.watchedSleeperIds &&
        wakeCfg.mustStayAsleepWindow &&
        step >= wakeCfg.mustStayAsleepWindow[0] &&
        step <= wakeCfg.mustStayAsleepWindow[1]
      ) {
        const woken: number[] = [];
        for (const id of wakeCfg.watchedSleeperIds) {
          const b = world.getBodyById(id) ?? world.bodiesByInternalId[id];
          if (b && !b.isSleeping) {
            woken.push(id);
          }
        }
        if (woken.length > 0) {
          results.push({
            id: "monitor-wake-isolation",
            label: "Monitor: Sleeper isolation",
            passed: false,
            step,
            observed: woken.length,
            expected: "0 isolated sleepers woken",
            bodyId: woken[0],
            affectedBodyIds: woken,
            threshold: 0,
            source: "monitor",
            window: `steps:${wakeCfg.mustStayAsleepWindow[0]}..${wakeCfg.mustStayAsleepWindow[1]}`,
            message: `Isolated sleeper body #${woken[0]} woke unexpectedly at step ${step}.`,
          });
        }
      }

      if (
        wakeCfg.expectedWakeIds &&
        wakeCfg.triggerStep !== undefined &&
        step >= wakeCfg.triggerStep
      ) {
        for (const id of wakeCfg.expectedWakeIds) {
          if (this.wokenSteps.has(id)) continue;
          const b = world.getBodyById(id) ?? world.bodiesByInternalId[id];
          if (b && !b.isSleeping) {
            this.wokenSteps.set(id, step);
          }
        }
        const deadline =
          wakeCfg.triggerStep + (wakeCfg.maxWakeLatencySteps ?? 10);
        if (step >= deadline) {
          const stillAsleep = wakeCfg.expectedWakeIds.filter(
            (id) => !this.wokenSteps.has(id),
          );
          if (stillAsleep.length > 0) {
            results.push({
              id: "monitor-wake-latency",
              label: "Monitor: Expected wake response",
              passed: false,
              step,
              observed: step - wakeCfg.triggerStep,
              expected: `<= ${wakeCfg.maxWakeLatencySteps ?? 10} steps`,
              unit: "steps",
              bodyId: stillAsleep[0],
              affectedBodyIds: stillAsleep,
              threshold: wakeCfg.maxWakeLatencySteps ?? 10,
              source: "monitor",
              window: `after-step:${wakeCfg.triggerStep}`,
              message: `Body #${stillAsleep[0]} failed to wake within ${wakeCfg.maxWakeLatencySteps ?? 10} steps of trigger step ${wakeCfg.triggerStep}.`,
            });
          }
        }
      }
    }

    return results;
  }
}
