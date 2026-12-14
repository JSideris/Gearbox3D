import type { AdapterWorld } from "../../adapters/types.js";
import {
  cppEulerXYZToQuat,
  quatFromAxisAngle,
} from "../../scenarios/metrics.js";
import type { InvariantResult } from "../../scenarios/types.js";
import type {
  BenchmarkWorkloadDefinition,
  VisualBodyDescriptor,
  VisualSpringDescriptor,
  WorkloadState,
} from "../types.js";
import {
  buildStandardLadder,
  checkAllAdapterBodiesFinite,
} from "./performance.js";

function computeSingleBodyEnergy(
  world: AdapterWorld,
  bodyId: number,
  gravityMag: number,
  refY = 0,
): number {
  const p = world.getBodyPose(bodyId);
  const v = world.getBodyVelocity(bodyId);
  const mp = world.getBodyMassProperties(bodyId);
  if (!p || !v || !mp || mp.mass <= 0) return 0;

  const keLin = 0.5 * mp.mass * (v.vx * v.vx + v.vy * v.vy + v.vz * v.vz);
  const pe = mp.mass * gravityMag * (p.y - refY);

  // Rotate world angular velocity into body-local frame by conj(q)
  const qx = -p.qx;
  const qy = -p.qy;
  const qz = -p.qz;
  const qw = p.qw;
  const tx = 2 * (qy * v.wz - qz * v.wy);
  const ty = 2 * (qz * v.wx - qx * v.wz);
  const tz = 2 * (qx * v.wy - qy * v.wx);
  const lx = v.wx + qw * tx + (qy * tz - qz * ty);
  const ly = v.wy + qw * ty + (qz * tx - qx * tz);
  const lz = v.wz + qw * tz + (qx * ty - qy * tx);

  const [ix, iy, iz] = mp.inertiaDiag;
  const keRot = 0.5 * (ix * lx * lx + iy * ly * ly + iz * lz * lz);
  return keLin + keRot + pe;
}

// ============================================================================
// 7. elastic-sphere-bounce
// ============================================================================
const elasticSphereBounce: BenchmarkWorkloadDefinition = {
  id: "elastic-sphere-bounce",
  revision: 1,
  title: "Elastic Sphere Bounce (e = 1.0)",
  category: "fidelity",
  summary:
    "Unit-mass elastic sphere (e=1, μ=0, r=0.5) dropped from y₀=5.5 m onto a flat floor, tracking bounce apex conservation and artificial energy gain.",
  measureLabel: "Peak height error & energy gain",
  requiredCapabilities: ["rigid-body-3d"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 0,
  steadySteps: 360,
  visualSteps: 360,
  camera: {
    id: "side",
    label: "Side",
    projection: "perspective",
    position: [0, 3.5, 11],
    target: [0, 2.8, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() from step 0..360 after a throwaway 20-step JIT warm-up and clean reset.",
  tolerances: [
    { id: "finite-state", label: "All bodies finite", expected: "0 non-finite" },
    { id: "energy-gain", label: "Max energy gain", expected: "<= 3.0%", unit: "%" },
    { id: "peak-height-err", label: "Peak bounce height error", expected: "<= 0.25 m", unit: "m" },
  ],
  matchedWorkloadConfig: {
    gravity: [0, -9.81, 0],
    dt: 1 / 60,
    velocityIterations: 8,
    positionIterations: 3,
    substeps: 1,
    allowSleeping: false,
    linearDamping: 0,
    angularDamping: 0,
    restitutionVelocityThreshold: 0,
    restitutionCombineRule: "max",
  },
  accuracyLadder: buildStandardLadder({
    gravity: [0, -9.81, 0],
    dt: 1 / 60,
    allowSleeping: false,
    linearDamping: 0,
    angularDamping: 0,
    restitutionVelocityThreshold: 0,
    restitutionCombineRule: "max",
  }),
  setup(world, ctx): WorkloadState {
    const damping = ctx.profile === "defaults" ? undefined : 0;
    world.createBody({
      id: 1,
      type: "fixed",
      shape: "plane",
      position: [0, 0, 0],
      normal: [0, 1, 0],
      restitution: 1.0,
      friction: 0,
      restitutionCombineRule: ctx.profile === "defaults" ? undefined : "max",
    });
    world.createBody({
      id: 2,
      type: "dynamic",
      shape: "sphere",
      position: [0, 5.5, 0],
      radius: 0.5,
      mass: 1.0,
      restitution: 1.0,
      friction: 0,
      canSleep: false,
      linearDamping: damping,
      angularDamping: damping,
      restitutionCombineRule: ctx.profile === "defaults" ? undefined : "max",
    });

    const e0 = computeSingleBodyEnergy(world, 2, 9.81, 0.5);
    return {
      bodyIds: [1, 2],
      dynamicBodyIds: [2],
      visuals: [
        { id: 1, type: "fixed", shape: "plane", normal: [0, 1, 0], colorHex: 0x334155 },
        { id: 2, type: "dynamic", shape: "sphere", radius: 0.5, colorHex: 0x38bdf8 },
      ],
      meta: {
        e0,
        y0: 5.5,
        maxE: e0,
        maxAbsDrift: 0,
        prevVy: 0,
        hasBounced: false,
        apexes: [] as number[],
      },
    };
  },
  validateInitialState(world, state): InvariantResult[] {
    const p = world.getBodyPose(2);
    const yOk = p !== null && Math.abs(p.y - 5.5) < 1e-3;
    return [
      {
        id: "initial-pose",
        label: "Initial sphere y0 = 5.5 m",
        passed: yOk,
        step: 0,
        observed: p?.y ?? NaN,
        expected: "5.5 m",
        unit: "m",
      },
      checkAllAdapterBodiesFinite(world, state.bodyIds, 0),
    ];
  },
  sampleStep(world, state): void {
    const p = world.getBodyPose(2);
    const v = world.getBodyVelocity(2);
    if (!p || !v) return;
    const e = computeSingleBodyEnergy(world, 2, 9.81, 0.5);
    const e0 = state.meta.e0 as number;
    if (e > (state.meta.maxE as number)) state.meta.maxE = e;
    const absDrift = Math.abs(e - e0);
    if (absDrift > (state.meta.maxAbsDrift as number)) {
      state.meta.maxAbsDrift = absDrift;
    }
    const prevVy = state.meta.prevVy as number;
    if (prevVy < -0.5 && v.vy > 0.5) {
      state.meta.hasBounced = true;
    }
    if (state.meta.hasBounced && prevVy > 0 && v.vy <= 0) {
      (state.meta.apexes as number[]).push(p.y);
    }
    state.meta.prevVy = v.vy;
  },
  measure(world, state): Record<string, number> {
    const e0 = (state.meta.e0 as number) || 1;
    const y0 = state.meta.y0 as number;
    const maxE = state.meta.maxE as number;
    const maxAbsDrift = state.meta.maxAbsDrift as number;
    const apexes = state.meta.apexes as number[];
    const finalApex = apexes.length > 0 ? apexes[apexes.length - 1] : (world.getBodyPose(2)?.y ?? 0);
    const peakHeightError =
      apexes.length > 0
        ? Math.max(...apexes.map((a) => Math.abs(a - y0)))
        : Math.abs(finalApex - y0);
    return {
      peakHeightErrorM: peakHeightError,
      maxEnergyGainPct: Math.max(0, ((maxE - e0) / e0) * 100),
      maxEnergyDriftPct: (maxAbsDrift / e0) * 100,
      finalApexHeightM: finalApex,
      bounceCount: apexes.length,
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "energy-gain",
        label: "Max energy gain",
        passed: (measurements.maxEnergyGainPct ?? Infinity) <= 3.0,
        step,
        observed: measurements.maxEnergyGainPct ?? Infinity,
        expected: "<= 3.0%",
        unit: "%",
      },
      {
        id: "peak-height-err",
        label: "Peak bounce height error",
        passed: (measurements.peakHeightErrorM ?? Infinity) <= 0.25,
        step,
        observed: measurements.peakHeightErrorM ?? Infinity,
        expected: "<= 0.25 m",
        unit: "m",
      },
    ];
  },
};

// ============================================================================
// 8. spinning-box-impact
// ============================================================================
const spinningBoxImpact: BenchmarkWorkloadDefinition = {
  id: "spinning-box-impact",
  revision: 1,
  title: "Spinning Box Oblique Impact",
  category: "fidelity",
  summary:
    "Tilted spinning rigid box (1.4×0.5×0.9, ω₀=(2,3,-1.5), e=1, μ=0) bouncing off a flat floor, testing coupled linear-rotational energy conservation under oblique corner impact.",
  measureLabel: "Peak & min energy ratio",
  requiredCapabilities: ["rigid-body-3d"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 0,
  steadySteps: 450,
  visualSteps: 450,
  camera: {
    id: "quarter",
    label: "3/4 View",
    projection: "perspective",
    position: [6, 4.5, 8],
    target: [0, 2.0, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() over 450 steps from exact analytical initial orientation and angular velocity.",
  tolerances: [
    { id: "finite-state", label: "All bodies finite", expected: "0 non-finite" },
    { id: "peak-energy-ratio", label: "Peak energy ratio (no phantom gain)", expected: "<= 1.03" },
    { id: "min-energy-ratio", label: "Min energy ratio (no collapse)", expected: ">= 0.65" },
  ],
  matchedWorkloadConfig: {
    gravity: [0, -9.81, 0],
    dt: 1 / 60,
    velocityIterations: 10,
    positionIterations: 4,
    substeps: 1,
    allowSleeping: false,
    linearDamping: 0,
    angularDamping: 0,
    restitutionVelocityThreshold: 0,
    restitutionCombineRule: "max",
  },
  accuracyLadder: buildStandardLadder({
    gravity: [0, -9.81, 0],
    dt: 1 / 60,
    allowSleeping: false,
    linearDamping: 0,
    angularDamping: 0,
    restitutionVelocityThreshold: 0,
    restitutionCombineRule: "max",
  }),
  setup(world, ctx): WorkloadState {
    const damping = ctx.profile === "defaults" ? undefined : 0;
    const q = cppEulerXYZToQuat(0.4, -0.3, 0.55);

    world.createBody({
      id: 1,
      type: "fixed",
      shape: "plane",
      position: [0, 0, 0],
      normal: [0, 1, 0],
      restitution: 1.0,
      friction: 0,
      restitutionCombineRule: ctx.profile === "defaults" ? undefined : "max",
    });
    world.createBody({
      id: 2,
      type: "dynamic",
      shape: "box",
      position: [0, 3.5, 0],
      quaternion: q,
      angularVelocity: [2.0, 3.0, -1.5],
      size: [1.4, 0.5, 0.9],
      mass: 1.0,
      restitution: 1.0,
      friction: 0,
      canSleep: false,
      linearDamping: damping,
      angularDamping: damping,
      restitutionCombineRule: ctx.profile === "defaults" ? undefined : "max",
    });

    const e0 = computeSingleBodyEnergy(world, 2, 9.81, 0);
    return {
      bodyIds: [1, 2],
      dynamicBodyIds: [2],
      visuals: [
        { id: 1, type: "fixed", shape: "plane", normal: [0, 1, 0], colorHex: 0x334155 },
        { id: 2, type: "dynamic", shape: "box", size: [1.4, 0.5, 0.9], colorHex: 0xf59e0b },
      ],
      meta: { e0, maxE: e0, minE: e0 },
    };
  },
  validateInitialState(world, state): InvariantResult[] {
    const e0 = state.meta.e0 as number;
    return [
      {
        id: "initial-energy",
        label: "Positive initial mechanical energy",
        passed: Number.isFinite(e0) && e0 > 20,
        step: 0,
        observed: e0,
        expected: "> 20 J",
        unit: "J",
      },
      checkAllAdapterBodiesFinite(world, state.bodyIds, 0),
    ];
  },
  sampleStep(world, state): void {
    const e = computeSingleBodyEnergy(world, 2, 9.81, 0);
    if (e > (state.meta.maxE as number)) state.meta.maxE = e;
    if (e < (state.meta.minE as number)) state.meta.minE = e;
  },
  measure(_world, state): Record<string, number> {
    const e0 = (state.meta.e0 as number) || 1;
    const maxE = state.meta.maxE as number;
    const minE = state.meta.minE as number;
    const peakRatio = maxE / e0;
    const minRatio = minE / e0;
    return {
      peakEnergyRatio: peakRatio,
      minEnergyRatio: minRatio,
      peakEnergyGainPct: Math.max(0, (peakRatio - 1) * 100),
      peakEnergyLossPct: Math.max(0, (1 - minRatio) * 100),
      initialEnergyJ: e0,
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "peak-energy-ratio",
        label: "Peak energy ratio",
        passed: (measurements.peakEnergyRatio ?? Infinity) <= 1.03,
        step,
        observed: measurements.peakEnergyRatio ?? Infinity,
        expected: "<= 1.03",
      },
      {
        id: "min-energy-ratio",
        label: "Min energy ratio",
        passed: (measurements.minEnergyRatio ?? 0) >= 0.65,
        step,
        observed: measurements.minEnergyRatio ?? 0,
        expected: ">= 0.65",
      },
    ];
  },
};

// ============================================================================
// 9. heavy-on-light-stack
// ============================================================================
const heavyOnLightStack: BenchmarkWorkloadDefinition = {
  id: "heavy-on-light-stack",
  revision: 1,
  title: "Heavy-on-Light Stack (10:1 Mass Ratio)",
  category: "fidelity",
  summary:
    "Three 1 kg light unit boxes supporting a 10 kg heavy top box (10:1 mass ratio, μ=0.7, e=0), measuring penetration compression, lateral drift, and settling jitter.",
  measureLabel: "Penetration, jitter & drift",
  requiredCapabilities: ["rigid-body-3d"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 0,
  steadySteps: 240,
  visualSteps: 240,
  camera: {
    id: "front",
    label: "Front 3/4",
    projection: "perspective",
    position: [5.5, 4.0, 7.5],
    target: [0, 2.2, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() over 240 steps for the 4-box 10:1 stack.",
  tolerances: [
    { id: "finite-state", label: "All bodies finite", expected: "0 non-finite" },
    { id: "penetration-proxy", label: "Max stack penetration proxy", expected: "< 0.12 m", unit: "m" },
    { id: "lateral-drift", label: "Max lateral drift", expected: "< 0.20 m", unit: "m" },
    { id: "rms-jitter", label: "Final-60-step RMS jitter", expected: "< 0.20 m/s", unit: "m/s" },
  ],
  matchedWorkloadConfig: {
    gravity: [0, -9.81, 0],
    dt: 1 / 60,
    velocityIterations: 12,
    positionIterations: 4,
    substeps: 1,
    allowSleeping: false,
    linearDamping: 0,
    angularDamping: 0,
  },
  accuracyLadder: buildStandardLadder({
    gravity: [0, -9.81, 0],
    dt: 1 / 60,
    allowSleeping: false,
    linearDamping: 0,
    angularDamping: 0,
  }),
  setup(world, ctx): WorkloadState {
    const damping = ctx.profile === "defaults" ? undefined : 0;
    world.createBody({
      id: 1,
      type: "fixed",
      shape: "plane",
      position: [0, 0, 0],
      normal: [0, 1, 0],
      friction: 0.7,
      restitution: 0,
    });
    const visuals: VisualBodyDescriptor[] = [
      { id: 1, type: "fixed", shape: "plane", normal: [0, 1, 0], colorHex: 0x334155 },
    ];
    for (let i = 0; i < 3; i++) {
      const id = 10 + i;
      world.createBody({
        id,
        type: "dynamic",
        shape: "box",
        position: [0, 0.5 + i * 1.0, 0],
        size: [1, 1, 1],
        mass: 1.0,
        friction: 0.7,
        restitution: 0,
        canSleep: false,
        linearDamping: damping,
        angularDamping: damping,
      });
      visuals.push({
        id,
        type: "dynamic",
        shape: "box",
        size: [1, 1, 1],
        colorHex: 0x38bdf8,
      });
    }
    world.createBody({
      id: 13,
      type: "dynamic",
      shape: "box",
      position: [0, 3.6, 0],
      size: [1.2, 1.2, 1.2],
      mass: 10.0,
      friction: 0.7,
      restitution: 0,
      canSleep: false,
      linearDamping: damping,
      angularDamping: damping,
    });
    visuals.push({
      id: 13,
      type: "dynamic",
      shape: "box",
      size: [1.2, 1.2, 1.2],
      colorHex: 0xf43f5e,
    });

    return {
      bodyIds: [1, 10, 11, 12, 13],
      dynamicBodyIds: [10, 11, 12, 13],
      visuals,
      meta: {
        maxPen: 0,
        maxDrift: 0,
        jitterSqSum: 0,
        jitterSamples: 0,
        totalSteps: 240,
      },
    };
  },
  validateInitialState(world, state): InvariantResult[] {
    const mpLight = world.getBodyMassProperties(10);
    const mpHeavy = world.getBodyMassProperties(13);
    const ratio =
      mpLight && mpHeavy && mpLight.mass > 0 ? mpHeavy.mass / mpLight.mass : 0;
    return [
      {
        id: "mass-ratio",
        label: "10:1 mass ratio verified",
        passed: Math.abs(ratio - 10) < 0.05,
        step: 0,
        observed: ratio,
        expected: "10.0",
      },
      checkAllAdapterBodiesFinite(world, state.bodyIds, 0),
    ];
  },
  sampleStep(world, state, step): void {
    const p0 = world.getBodyPose(10);
    const p1 = world.getBodyPose(11);
    const p2 = world.getBodyPose(12);
    const p3 = world.getBodyPose(13);
    if (!p0 || !p1 || !p2 || !p3) return;

    const pen = Math.max(
      0,
      0.5 - p0.y,
      p0.y + 1.0 - p1.y,
      p1.y + 1.0 - p2.y,
      p2.y + 1.1 - p3.y,
    );
    if (pen > (state.meta.maxPen as number)) state.meta.maxPen = pen;

    for (const p of [p0, p1, p2, p3]) {
      const drift = Math.hypot(p.x, p.z);
      if (drift > (state.meta.maxDrift as number)) state.meta.maxDrift = drift;
    }

    if (step > 180) {
      for (const id of state.dynamicBodyIds) {
        const v = world.getBodyVelocity(id);
        if (!v) continue;
        const speedSq = v.vx * v.vx + v.vy * v.vy + v.vz * v.vz;
        state.meta.jitterSqSum = (state.meta.jitterSqSum as number) + speedSq;
        state.meta.jitterSamples = (state.meta.jitterSamples as number) + 1;
      }
    }
  },
  measure(world, state): Record<string, number> {
    const p3 = world.getBodyPose(13);
    const samples = (state.meta.jitterSamples as number) || 0;
    const rmsJitter =
      samples > 0 ? Math.sqrt((state.meta.jitterSqSum as number) / samples) : 0;
    return {
      maxPenetrationProxyM: state.meta.maxPen as number,
      rmsJitterMps: rmsJitter,
      maxLateralDriftM: state.meta.maxDrift as number,
      topY: p3?.y ?? 0,
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "penetration-proxy",
        label: "Max stack penetration proxy",
        passed: (measurements.maxPenetrationProxyM ?? Infinity) < 0.12,
        step,
        observed: measurements.maxPenetrationProxyM ?? Infinity,
        expected: "< 0.12 m",
        unit: "m",
      },
      {
        id: "lateral-drift",
        label: "Max lateral drift",
        passed: (measurements.maxLateralDriftM ?? Infinity) < 0.2,
        step,
        observed: measurements.maxLateralDriftM ?? Infinity,
        expected: "< 0.20 m",
        unit: "m",
      },
      {
        id: "rms-jitter",
        label: "Final-60-step RMS jitter",
        passed: (measurements.rmsJitterMps ?? Infinity) < 0.2,
        step,
        observed: measurements.rmsJitterMps ?? Infinity,
        expected: "< 0.20 m/s",
        unit: "m/s",
      },
    ];
  },
};

// ============================================================================
// 10. friction-ramp
// ============================================================================
const RAMP_ANGLES_DEG = [10, 14, 18, 21, 24, 26.5, 29, 32, 35, 39, 43];
const ANALYTICAL_CRITICAL_DEG = (Math.atan(0.5) * 180) / Math.PI; // ~26.565 deg

const frictionRamp: BenchmarkWorkloadDefinition = {
  id: "friction-ramp",
  revision: 1,
  title: "Coulomb Friction Ramp Sweep (11 Angles)",
  category: "fidelity",
  summary:
    "11 parallel inclined ramps from 10° to 43° with μ=0.5 (analytical θc = arctan(0.5) ≈ 26.565°), measuring Coulomb static-to-sliding threshold accuracy and hold creep.",
  measureLabel: "Critical angle error & creep",
  requiredCapabilities: ["rigid-body-3d"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 0,
  steadySteps: 180,
  visualSteps: 180,
  camera: {
    id: "overview",
    label: "Overview",
    projection: "perspective",
    position: [14, 14, 24],
    target: [0, 1, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() over 180 steps across 11 independent inclined ramp-box pairs.",
  tolerances: [
    { id: "finite-state", label: "All bodies finite", expected: "0 non-finite" },
    { id: "monotonic-transition", label: "Monotonic hold→slide transition", expected: "1 (monotonic)" },
    { id: "critical-angle-err", label: "Critical angle error", expected: "<= 4.0°", unit: "deg" },
    { id: "hold-creep", label: "Max hold creep (< 24.5°)", expected: "< 0.10 m", unit: "m" },
  ],
  matchedWorkloadConfig: {
    gravity: [0, -9.81, 0],
    dt: 1 / 60,
    velocityIterations: 10,
    positionIterations: 4,
    substeps: 1,
    allowSleeping: false,
    linearDamping: 0,
    angularDamping: 0,
    frictionCombineRule: "average",
  },
  accuracyLadder: buildStandardLadder({
    gravity: [0, -9.81, 0],
    dt: 1 / 60,
    allowSleeping: false,
    linearDamping: 0,
    angularDamping: 0,
    frictionCombineRule: "average",
  }),
  setup(world, ctx): WorkloadState {
    const bodyIds: number[] = [];
    const dynamicBodyIds: number[] = [];
    const visuals: VisualBodyDescriptor[] = [];
    const ramps: Array<{
      angleDeg: number;
      boxId: number;
      startPos: [number, number, number];
      downDir: [number, number, number];
    }> = [];
    const damping = ctx.profile === "defaults" ? undefined : 0;
    const fRule = ctx.profile === "defaults" ? undefined : ("average" as const);

    for (let i = 0; i < RAMP_ANGLES_DEG.length; i++) {
      const deg = RAMP_ANGLES_DEG[i];
      const rad = (deg * Math.PI) / 180;
      const z = (i - 5) * 3.0;
      const q = quatFromAxisAngle(0, 0, 1, -rad);
      const nx = Math.sin(rad);
      const ny = Math.cos(rad);
      const tx = Math.cos(rad);
      const ty = -Math.sin(rad);

      const rampId = 1 + i;
      world.createBody({
        id: rampId,
        type: "fixed",
        shape: "box",
        position: [0, 0, z],
        quaternion: q,
        size: [12, 0.4, 1.8],
        friction: 0.5,
        sFriction: 0.5,
        kFriction: 0.5,
        restitution: 0,
        frictionCombineRule: fRule,
      });
      bodyIds.push(rampId);
      visuals.push({
        id: rampId,
        type: "fixed",
        shape: "box",
        size: [12, 0.4, 1.8],
        colorHex: 0x475569,
      });

      const boxId = 100 + i;
      // Place box slightly upslope (s = -2.0) and flush on ramp top (0.2 + 0.5 = 0.7 along normal)
      const bx = -2.0 * tx + 0.7 * nx;
      const by = -2.0 * ty + 0.7 * ny;
      world.createBody({
        id: boxId,
        type: "dynamic",
        shape: "box",
        position: [bx, by, z],
        quaternion: q,
        size: [1, 1, 1],
        mass: 1.0,
        friction: 0.5,
        sFriction: 0.5,
        kFriction: 0.5,
        restitution: 0,
        canSleep: false,
        linearDamping: damping,
        angularDamping: damping,
        frictionCombineRule: fRule,
      });
      bodyIds.push(boxId);
      dynamicBodyIds.push(boxId);
      visuals.push({
        id: boxId,
        type: "dynamic",
        shape: "box",
        size: [1, 1, 1],
        colorHex: deg < ANALYTICAL_CRITICAL_DEG ? 0x34d399 : 0xf43f5e,
      });
      ramps.push({
        angleDeg: deg,
        boxId,
        startPos: [bx, by, z],
        downDir: [tx, ty, 0],
      });
    }

    return { bodyIds, dynamicBodyIds, visuals, meta: { ramps } };
  },
  validateInitialState(world, state): InvariantResult[] {
    return [
      {
        id: "initial-count",
        label: "11 ramps + 11 boxes",
        passed: world.getBodyCount() === 22,
        step: 0,
        observed: world.getBodyCount(),
        expected: "22 bodies",
      },
      checkAllAdapterBodiesFinite(world, state.bodyIds, 0),
    ];
  },
  measure(world, state): Record<string, number> {
    const ramps = state.meta.ramps as Array<{
      angleDeg: number;
      boxId: number;
      startPos: [number, number, number];
      downDir: [number, number, number];
    }>;

    const slideThreshold = 0.25;
    let maxHoldCreep = 0;
    const slidingFlags: boolean[] = [];

    for (const r of ramps) {
      const p = world.getBodyPose(r.boxId);
      if (!p) {
        slidingFlags.push(false);
        continue;
      }
      const disp =
        (p.x - r.startPos[0]) * r.downDir[0] +
        (p.y - r.startPos[1]) * r.downDir[1];
      if (r.angleDeg < 24.5) {
        maxHoldCreep = Math.max(maxHoldCreep, Math.abs(disp));
      }
      slidingFlags.push(disp > slideThreshold);
    }

    // Check monotonic hold -> slide transition
    let seenSlide = false;
    let monotonic = true;
    let highestHold = RAMP_ANGLES_DEG[0];
    let lowestSlide = RAMP_ANGLES_DEG[RAMP_ANGLES_DEG.length - 1];
    let anyHold = false;
    let anySlide = false;

    for (let i = 0; i < ramps.length; i++) {
      if (slidingFlags[i]) {
        if (!anySlide) lowestSlide = ramps[i].angleDeg;
        anySlide = true;
        seenSlide = true;
      } else {
        anyHold = true;
        highestHold = ramps[i].angleDeg;
        if (seenSlide) monotonic = false;
      }
    }

    const estCrit =
      anyHold && anySlide
        ? (highestHold + lowestSlide) * 0.5
        : anySlide
          ? RAMP_ANGLES_DEG[0]
          : RAMP_ANGLES_DEG[RAMP_ANGLES_DEG.length - 1];
    const critErr = Math.abs(estCrit - ANALYTICAL_CRITICAL_DEG);

    return {
      criticalAngleErrorDeg: critErr,
      estimatedCriticalAngleDeg: estCrit,
      analyticalCriticalAngleDeg: ANALYTICAL_CRITICAL_DEG,
      maxHoldCreepM: maxHoldCreep,
      monotonicTransition: monotonic && anyHold && anySlide ? 1 : 0,
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "monotonic-transition",
        label: "Monotonic hold→slide transition",
        passed: (measurements.monotonicTransition ?? 0) === 1,
        step,
        observed: measurements.monotonicTransition ?? 0,
        expected: "1 (monotonic)",
      },
      {
        id: "critical-angle-err",
        label: "Critical angle error",
        passed: (measurements.criticalAngleErrorDeg ?? Infinity) <= 4.0,
        step,
        observed: measurements.criticalAngleErrorDeg ?? Infinity,
        expected: "<= 4.0°",
        unit: "deg",
      },
      {
        id: "hold-creep",
        label: "Max hold creep (< 24.5°)",
        passed: (measurements.maxHoldCreepM ?? Infinity) < 0.1,
        step,
        observed: measurements.maxHoldCreepM ?? Infinity,
        expected: "< 0.10 m",
        unit: "m",
      },
    ];
  },
};

// ============================================================================
// 11. damped-oscillator
// ============================================================================
const dampedOscillator: BenchmarkWorkloadDefinition = {
  id: "damped-oscillator",
  revision: 1,
  title: "Damped Spring Oscillator (Analytical)",
  category: "fidelity",
  summary:
    "Zero-G overhead anchor + 1 kg sphere on a vertical spring (L₀=2 m, f=2 Hz, ζ=0.15) displaced by -1 m and compared step-by-step against the exact analytical underdamped solution.",
  measureLabel: "RMS displacement & envelope error",
  requiredCapabilities: ["rigid-body-3d", "joints-spring"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 0,
  steadySteps: 240,
  visualSteps: 240,
  camera: {
    id: "front",
    label: "Front",
    projection: "perspective",
    position: [0, 3.2, 8],
    target: [0, 3.2, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() over 240 steps of the analytical zero-G damped harmonic oscillator.",
  tolerances: [
    { id: "finite-state", label: "All bodies finite", expected: "0 non-finite" },
    { id: "rms-disp-err", label: "RMS displacement error", expected: "<= 0.12 m", unit: "m" },
    { id: "peak-env-err", label: "Peak envelope error", expected: "<= 15.0%", unit: "%" },
  ],
  matchedWorkloadConfig: {
    gravity: [0, 0, 0],
    dt: 1 / 60,
    velocityIterations: 10,
    positionIterations: 4,
    substeps: 1,
    allowSleeping: false,
    linearDamping: 0,
    angularDamping: 0,
  },
  accuracyLadder: buildStandardLadder({
    gravity: [0, 0, 0],
    dt: 1 / 60,
    allowSleeping: false,
    linearDamping: 0,
    angularDamping: 0,
  }),
  setup(world, ctx): WorkloadState {
    const damping = ctx.profile === "defaults" ? undefined : 0;
    const anchorY = 5.0;
    const restLen = 2.0;
    const yEq = anchorY - restLen; // 3.0
    const y0 = 2.0; // x0 = -1.0
    const freqHz = 2.0;
    const zeta = 0.15;

    world.createBody({
      id: 1,
      type: "fixed",
      shape: "sphere",
      position: [0, anchorY, 0],
      radius: 0.2,
    });
    world.createBody({
      id: 2,
      type: "dynamic",
      shape: "sphere",
      position: [0, y0, 0],
      radius: 0.4,
      mass: 1.0,
      canSleep: false,
      linearDamping: damping,
      angularDamping: damping,
    });
    world.createJoint({
      id: 1,
      type: "spring",
      bodyAId: 1,
      bodyBId: 2,
      anchorA: [0, 0, 0],
      anchorB: [0, 0, 0],
      length: restLen,
      frequencyHz: freqHz,
      dampingRatio: zeta,
    });

    const visuals: VisualBodyDescriptor[] = [
      { id: 1, type: "fixed", shape: "sphere", radius: 0.2, colorHex: 0xf59e0b },
      { id: 2, type: "dynamic", shape: "sphere", radius: 0.4, colorHex: 0x38bdf8 },
    ];
    const springs: VisualSpringDescriptor[] = [
      { bodyAId: 1, bodyBId: 2, colorHex: 0x94a3b8 },
    ];

    return {
      bodyIds: [1, 2],
      dynamicBodyIds: [2],
      visuals,
      springs,
      meta: {
        yEq,
        x0: y0 - yEq,
        freqHz,
        zeta,
        dt: ctx.dt,
        sqErrSum: 0,
        samples: 0,
        prevVy: 0,
        maxEnvErrPct: 0,
        peaksCount: 0,
      },
    };
  },
  validateInitialState(world, state): InvariantResult[] {
    const p = world.getBodyPose(2);
    return [
      {
        id: "initial-displacement",
        label: "Initial sphere at y0 = 2.0 m",
        passed: p !== null && Math.abs(p.y - 2.0) < 1e-3,
        step: 0,
        observed: p?.y ?? NaN,
        expected: "2.0 m",
        unit: "m",
      },
      checkAllAdapterBodiesFinite(world, state.bodyIds, 0),
    ];
  },
  sampleStep(world, state, step): void {
    const p = world.getBodyPose(2);
    const v = world.getBodyVelocity(2);
    if (!p || !v) return;
    const yEq = state.meta.yEq as number;
    const x0 = state.meta.x0 as number;
    const f = state.meta.freqHz as number;
    const zeta = state.meta.zeta as number;
    const dt = (state.meta.dt as number) || 1 / 60;
    const t = step * dt;
    const w0 = 2 * Math.PI * f;
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    const env = Math.abs(x0) * Math.exp(-zeta * w0 * t);
    const exactX =
      x0 *
      Math.exp(-zeta * w0 * t) *
      (Math.cos(wd * t) + (zeta / Math.sqrt(1 - zeta * zeta)) * Math.sin(wd * t));
    const obsX = p.y - yEq;
    const err = obsX - exactX;
    state.meta.sqErrSum = (state.meta.sqErrSum as number) + err * err;
    state.meta.samples = (state.meta.samples as number) + 1;

    const prevVy = state.meta.prevVy as number;
    // Detect turning point (peak/trough) where velocity changes sign and envelope is significant
    if (
      step > 2 &&
      env > 0.08 &&
      ((prevVy > 0 && v.vy <= 0) || (prevVy < 0 && v.vy >= 0))
    ) {
      const envErrPct = (Math.abs(Math.abs(obsX) - env) / env) * 100;
      if (envErrPct > (state.meta.maxEnvErrPct as number)) {
        state.meta.maxEnvErrPct = envErrPct;
      }
      state.meta.peaksCount = (state.meta.peaksCount as number) + 1;
    }
    state.meta.prevVy = v.vy;
  },
  measure(world, state): Record<string, number> {
    const samples = (state.meta.samples as number) || 0;
    const rms =
      samples > 0 ? Math.sqrt((state.meta.sqErrSum as number) / samples) : 0;
    const p = world.getBodyPose(2);
    const yEq = state.meta.yEq as number;
    return {
      rmsDisplacementErrorM: rms,
      peakEnvelopeErrorPct: state.meta.maxEnvErrPct as number,
      finalDisplacementM: p ? p.y - yEq : 0,
      peaksDetected: state.meta.peaksCount as number,
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "rms-disp-err",
        label: "RMS displacement error",
        passed: (measurements.rmsDisplacementErrorM ?? Infinity) <= 0.12,
        step,
        observed: measurements.rmsDisplacementErrorM ?? Infinity,
        expected: "<= 0.12 m",
        unit: "m",
      },
      {
        id: "peak-env-err",
        label: "Peak envelope error",
        passed: (measurements.peakEnvelopeErrorPct ?? Infinity) <= 15.0,
        step,
        observed: measurements.peakEnvelopeErrorPct ?? Infinity,
        expected: "<= 15.0%",
        unit: "%",
      },
    ];
  },
};

// ============================================================================
// 12. coplanar-seam-traversal
// ============================================================================
function buildCoplanarMeshFloor(): { vertices: number[]; indices: number[] } {
  const nx = 8;
  const nz = 2;
  const minX = -6;
  const maxX = 10;
  const minZ = -3;
  const maxZ = 3;
  const vertices: number[] = [];
  for (let iz = 0; iz <= nz; iz++) {
    const z = minZ + ((maxZ - minZ) * iz) / nz;
    for (let ix = 0; ix <= nx; ix++) {
      const x = minX + ((maxX - minX) * ix) / nx;
      vertices.push(x, 0, z);
    }
  }
  const stride = nx + 1;
  const indices: number[] = [];
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const v00 = iz * stride + ix;
      const v10 = v00 + 1;
      const v01 = (iz + 1) * stride + ix;
      const v11 = v01 + 1;
      // CCW winding for outward +Y normal: (0,0,+dz) x (+dx,0,0) = (0,+1,0)
      indices.push(v00, v01, v11);
      indices.push(v00, v11, v10);
    }
  }
  return { vertices, indices };
}

const coplanarSeamTraversal: BenchmarkWorkloadDefinition = {
  id: "coplanar-seam-traversal",
  revision: 1,
  title: "Coplanar Mesh Seam Traversal (32 Triangles)",
  category: "fidelity",
  summary:
    "Frictionless unit box sliding at v₀=(5,0,0) across a 32-triangle coplanar triangle-mesh floor, testing internal edge / ghost collision suppression.",
  measureLabel: "Spurious vertical impulse & drift",
  requiredCapabilities: ["rigid-body-3d", "shape-triangle-mesh"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 0,
  steadySteps: 180,
  visualSteps: 180,
  camera: {
    id: "side",
    label: "Side 3/4",
    projection: "perspective",
    position: [2, 5.5, 13],
    target: [2, 0.5, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() over 180 steps as the box traverses 8 coplanar quad seams.",
  tolerances: [
    { id: "finite-state", label: "All bodies finite", expected: "0 non-finite" },
    { id: "vertical-dev", label: "Max vertical deviation", expected: "< 0.08 m", unit: "m" },
    { id: "lateral-dev", label: "Max lateral deviation", expected: "< 0.05 m", unit: "m" },
    { id: "spurious-vy", label: "Max spurious vertical velocity", expected: "< 0.5 m/s", unit: "m/s" },
    { id: "forward-progress", label: "Forward traversal X", expected: "finalX > 3.0 m", unit: "m" },
  ],
  matchedWorkloadConfig: {
    gravity: [0, -9.81, 0],
    dt: 1 / 60,
    velocityIterations: 10,
    positionIterations: 4,
    substeps: 1,
    allowSleeping: false,
    linearDamping: 0,
    angularDamping: 0,
  },
  accuracyLadder: buildStandardLadder({
    gravity: [0, -9.81, 0],
    dt: 1 / 60,
    allowSleeping: false,
    linearDamping: 0,
    angularDamping: 0,
  }),
  setup(world, ctx): WorkloadState {
    const damping = ctx.profile === "defaults" ? undefined : 0;
    const { vertices, indices } = buildCoplanarMeshFloor();

    world.createBody({
      id: 1,
      type: "fixed",
      shape: "triangle-mesh",
      position: [0, 0, 0],
      vertices,
      indices,
      friction: 0,
      sFriction: 0,
      kFriction: 0,
      restitution: 0,
    });
    world.createBody({
      id: 2,
      type: "dynamic",
      shape: "box",
      position: [-4.5, 0.5, 0],
      linearVelocity: [5.0, 0, 0],
      size: [1, 1, 1],
      mass: 1.0,
      friction: 0,
      sFriction: 0,
      kFriction: 0,
      restitution: 0,
      canSleep: false,
      linearDamping: damping,
      angularDamping: damping,
    });

    return {
      bodyIds: [1, 2],
      dynamicBodyIds: [2],
      visuals: [
        {
          id: 1,
          type: "fixed",
          shape: "triangle-mesh",
          vertices,
          indices,
          colorHex: 0x475569,
        },
        { id: 2, type: "dynamic", shape: "box", size: [1, 1, 1], colorHex: 0x38bdf8 },
      ],
      meta: {
        maxSpuriousVy: 0,
        maxVertDev: 0,
        maxLatDev: 0,
      },
    };
  },
  validateInitialState(world, state): InvariantResult[] {
    const p = world.getBodyPose(2);
    const v = world.getBodyVelocity(2);
    return [
      {
        id: "initial-launch",
        label: "Initial box pose & launch velocity",
        passed:
          p !== null &&
          v !== null &&
          Math.abs(p.x - -4.5) < 1e-3 &&
          Math.abs(v.vx - 5.0) < 1e-3,
        step: 0,
        observed: v?.vx ?? NaN,
        expected: "vx = 5.0 m/s at x = -4.5 m",
      },
      checkAllAdapterBodiesFinite(world, state.bodyIds, 0),
    ];
  },
  sampleStep(world, state): void {
    const p = world.getBodyPose(2);
    const v = world.getBodyVelocity(2);
    if (!p || !v) return;
    const vertDev = Math.abs(p.y - 0.5);
    const latDev = Math.abs(p.z);
    const absVy = Math.abs(v.vy);
    if (vertDev > (state.meta.maxVertDev as number)) state.meta.maxVertDev = vertDev;
    if (latDev > (state.meta.maxLatDev as number)) state.meta.maxLatDev = latDev;
    if (absVy > (state.meta.maxSpuriousVy as number)) state.meta.maxSpuriousVy = absVy;
  },
  measure(world, state): Record<string, number> {
    const p = world.getBodyPose(2);
    return {
      maxSpuriousVyMps: state.meta.maxSpuriousVy as number,
      maxVerticalDeviationM: state.meta.maxVertDev as number,
      maxLateralDeviationM: state.meta.maxLatDev as number,
      finalX: p?.x ?? -999,
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "vertical-dev",
        label: "Max vertical deviation",
        passed: (measurements.maxVerticalDeviationM ?? Infinity) < 0.08,
        step,
        observed: measurements.maxVerticalDeviationM ?? Infinity,
        expected: "< 0.08 m",
        unit: "m",
      },
      {
        id: "lateral-dev",
        label: "Max lateral deviation",
        passed: (measurements.maxLateralDeviationM ?? Infinity) < 0.05,
        step,
        observed: measurements.maxLateralDeviationM ?? Infinity,
        expected: "< 0.05 m",
        unit: "m",
      },
      {
        id: "spurious-vy",
        label: "Max spurious vertical velocity",
        passed: (measurements.maxSpuriousVyMps ?? Infinity) < 0.5,
        step,
        observed: measurements.maxSpuriousVyMps ?? Infinity,
        expected: "< 0.5 m/s",
        unit: "m/s",
      },
      {
        id: "forward-progress",
        label: "Forward traversal X",
        passed: (measurements.finalX ?? -999) > 3.0,
        step,
        observed: measurements.finalX ?? -999,
        expected: "> 3.0 m",
        unit: "m",
      },
    ];
  },
};

export const FIDELITY_WORKLOADS: BenchmarkWorkloadDefinition[] = [
  elasticSphereBounce,
  spinningBoxImpact,
  heavyOnLightStack,
  frictionRamp,
  dampedOscillator,
  coplanarSeamTraversal,
];
