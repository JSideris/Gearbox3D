import type { AdapterWorld } from "../../../adapters/types.js";
import { quatFromAxisAngle } from "../../../scenarios/metrics.js";
import type { InvariantResult } from "../../../scenarios/types.js";
import type {
  BenchmarkWorkloadDefinition,
  WorkloadState,
} from "../../types.js";
import {
  buildStandardLadder,
  checkAllAdapterBodiesFinite,
} from "../performance/ladder-and-checks.js";

function computeRotationalKinematics(
  world: AdapterWorld,
  bodyId: number,
): { keRot: number; angMomMag: number } {
  const p = world.getBodyPose(bodyId);
  const v = world.getBodyVelocity(bodyId);
  const mp = world.getBodyMassProperties(bodyId);
  if (!p || !v || !mp || mp.mass <= 0) return { keRot: 0, angMomMag: 0 };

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
  const Lx = ix * lx;
  const Ly = iy * ly;
  const Lz = iz * lz;
  return { keRot, angMomMag: Math.hypot(Lx, Ly, Lz) };
}

function rotateVecByQuat(
  qx: number,
  qy: number,
  qz: number,
  qw: number,
  vx: number,
  vy: number,
  vz: number,
): [number, number, number] {
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [
    vx + qw * tx + (qy * tz - qz * ty),
    vy + qw * ty + (qz * tx - qx * tz),
    vz + qw * tz + (qx * ty - qy * tx),
  ];
}

// ============================================================================
// 20. rolling-cylinder-chatter (Extended Fidelity 2)
// ============================================================================
export const rollingCylinderChatter: BenchmarkWorkloadDefinition = {
  id: "rolling-cylinder-chatter",
  revision: 1,
  title: "Rolling Cylinder Surface Chatter",
  category: "fidelity",
  summary:
    "Unit-radius cylinder rolling across a flat floor at 3 m/s measuring vertical center-height ripple (chatter).",
  measureLabel: "Max vertical Y ripple",
  requiredCapabilities: ["rigid-body-3d"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 0,
  steadySteps: 180,
  visualSteps: 180,
  camera: {
    id: "side",
    label: "Side",
    projection: "perspective",
    position: [2, 3, 9],
    target: [2, 0.8, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() over 180 steps of a rolling cylinder.",
  tolerances: [
    { id: "finite-state", label: "All bodies finite", expected: "0 non-finite" },
    { id: "y-ripple", label: "Max Y center ripple", expected: "< 0.015 m", unit: "m" },
    { id: "forward-roll", label: "Forward travel X", expected: "> 4.0 m", unit: "m" },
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
    const r = 0.5;
    const q = quatFromAxisAngle(1, 0, 0, Math.PI / 2);
    world.createBody({
      id: 1,
      type: "fixed",
      shape: "plane",
      position: [0, 0, 0],
      normal: [0, 1, 0],
      friction: 0.6,
      restitution: 0,
    });
    world.createBody({
      id: 2,
      type: "dynamic",
      shape: "cylinder",
      position: [-4.0, r, 0],
      quaternion: q,
      linearVelocity: [3.0, 0, 0],
      angularVelocity: [0, 0, -3.0 / r],
      radius: r,
      halfHeight: 0.6,
      mass: 2.0,
      friction: 0.6,
      restitution: 0,
      canSleep: false,
      linearDamping: damping,
      angularDamping: damping,
    });
    return {
      bodyIds: [1, 2],
      dynamicBodyIds: [2],
      visuals: [
        { id: 1, type: "fixed", shape: "plane", normal: [0, 1, 0], colorHex: 0x334155 },
        { id: 2, type: "dynamic", shape: "cylinder", radius: r, halfHeight: 0.6, colorHex: 0x38bdf8 },
      ],
      meta: { r, minY: r, maxY: r },
    };
  },
  validateInitialState(world, state): InvariantResult[] {
    return [checkAllAdapterBodiesFinite(world, state.bodyIds, 0)];
  },
  sampleStep(world, state, step): void {
    if (step < 15) return;
    const p = world.getBodyPose(2);
    if (!p) return;
    if (p.y < (state.meta.minY as number)) state.meta.minY = p.y;
    if (p.y > (state.meta.maxY as number)) state.meta.maxY = p.y;
  },
  measure(world, state): Record<string, number> {
    const p = world.getBodyPose(2);
    const ripple = (state.meta.maxY as number) - (state.meta.minY as number);
    return {
      maxYRippleM: ripple,
      finalX: p?.x ?? -999,
      finalY: p?.y ?? 0,
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "y-ripple",
        label: "Max Y center ripple",
        passed: (measurements.maxYRippleM ?? Infinity) < 0.015,
        step,
        observed: measurements.maxYRippleM ?? Infinity,
        expected: "< 0.015 m",
        unit: "m",
      },
      {
        id: "forward-roll",
        label: "Forward travel X",
        passed: step < 120 || (measurements.finalX ?? -999) > 4.0,
        step,
        observed: measurements.finalX ?? -999,
        expected: "> 4.0 m",
        unit: "m",
      },
    ];
  },
};

// ============================================================================
// 22. free-rotation-dzhanibekov (Extended Fidelity 4)
// ============================================================================
export const freeRotationDzhanibekov: BenchmarkWorkloadDefinition = {
  id: "free-rotation-dzhanibekov",
  revision: 1,
  title: "Free Rotation Dzhanibekov Tennis-Racket Flip",
  category: "fidelity",
  summary:
    "Zero-G asymmetric rigid box (0.4×1.0×1.8) spun near its unstable intermediate axis verifying rotational KE and angular momentum conservation.",
  measureLabel: "Rotational KE & |L| drift",
  requiredCapabilities: ["rigid-body-3d"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 0,
  steadySteps: 300,
  visualSteps: 300,
  camera: {
    id: "quarter",
    label: "3/4 View",
    projection: "perspective",
    position: [4, 3, 5],
    target: [0, 2, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() over 300 steps of torque-free intermediate-axis rotation.",
  tolerances: [
    { id: "finite-state", label: "All bodies finite", expected: "0 non-finite" },
    { id: "ke-drift", label: "Max rotational KE drift", expected: "<= 5.0%", unit: "%" },
    { id: "ang-mom-drift", label: "Max angular momentum |L| drift", expected: "<= 5.0%", unit: "%" },
  ],
  matchedWorkloadConfig: {
    gravity: [0, 0, 0],
    dt: 1 / 60,
    velocityIterations: 8,
    positionIterations: 3,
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
    world.createBody({
      id: 1,
      type: "dynamic",
      shape: "box",
      position: [0, 2, 0],
      size: [0.4, 1.0, 1.8],
      angularVelocity: [0.08, 7.5, 0.08],
      mass: 2.0,
      canSleep: false,
      linearDamping: damping,
      angularDamping: damping,
    });
    const init = computeRotationalKinematics(world, 1);
    return {
      bodyIds: [1],
      dynamicBodyIds: [1],
      visuals: [
        { id: 1, type: "dynamic", shape: "box", size: [0.4, 1.0, 1.8], colorHex: 0xf472b6 },
      ],
      meta: {
        ke0: init.keRot,
        L0: init.angMomMag,
        maxKeDriftPct: 0,
        maxLDriftPct: 0,
        minAxisY: 1,
      },
    };
  },
  validateInitialState(world, state): InvariantResult[] {
    const ke0 = state.meta.ke0 as number;
    return [
      {
        id: "initial-ke",
        label: "Positive initial rotational KE",
        passed: Number.isFinite(ke0) && ke0 > 1.0,
        step: 0,
        observed: ke0,
        expected: "> 1.0 J",
        unit: "J",
      },
      checkAllAdapterBodiesFinite(world, state.bodyIds, 0),
    ];
  },
  sampleStep(world, state): void {
    const cur = computeRotationalKinematics(world, 1);
    const ke0 = (state.meta.ke0 as number) || 1;
    const L0 = (state.meta.L0 as number) || 1;
    const keDrift = (Math.abs(cur.keRot - ke0) / ke0) * 100;
    const lDrift = (Math.abs(cur.angMomMag - L0) / L0) * 100;
    if (keDrift > (state.meta.maxKeDriftPct as number)) {
      state.meta.maxKeDriftPct = keDrift;
    }
    if (lDrift > (state.meta.maxLDriftPct as number)) {
      state.meta.maxLDriftPct = lDrift;
    }
    const p = world.getBodyPose(1);
    if (p) {
      const yAxis = rotateVecByQuat(p.qx, p.qy, p.qz, p.qw, 0, 1, 0);
      if (yAxis[1] < (state.meta.minAxisY as number)) {
        state.meta.minAxisY = yAxis[1];
      }
    }
  },
  measure(_world, state): Record<string, number> {
    return {
      maxKeDriftPct: state.meta.maxKeDriftPct as number,
      maxAngMomDriftPct: state.meta.maxLDriftPct as number,
      minIntermediateAxisDotY: state.meta.minAxisY as number,
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "ke-drift",
        label: "Max rotational KE drift",
        passed: (measurements.maxKeDriftPct ?? Infinity) <= 5.0,
        step,
        observed: measurements.maxKeDriftPct ?? Infinity,
        expected: "<= 5.0%",
        unit: "%",
      },
      {
        id: "ang-mom-drift",
        label: "Max angular momentum |L| drift",
        passed: (measurements.maxAngMomDriftPct ?? Infinity) <= 5.0,
        step,
        observed: measurements.maxAngMomDriftPct ?? Infinity,
        expected: "<= 5.0%",
        unit: "%",
      },
    ];
  },
};
