import type { AdapterWorld } from "../../../adapters/types.js";
import type { InvariantResult } from "../../../scenarios/types.js";
import type {
  BenchmarkWorkloadDefinition,
  VisualBodyDescriptor,
  WorkloadSetupContext,
  WorkloadState,
} from "../../types.js";
import {
  buildStandardLadder,
  checkAllAdapterBodiesFinite,
} from "./ladder-and-checks.js";

// ============================================================================
// 1. separated-free-fall
// ============================================================================
export const separatedFreeFall: BenchmarkWorkloadDefinition = {
  id: "separated-free-fall",
  revision: 1,
  title: "Separated Free Fall (2,000 Spheres)",
  category: "performance",
  summary:
    "2,000 non-colliding dynamic spheres integrating under gravity (mirroring cpp/benchmarks/benchmark-runner.cpp) to isolate integration & broadphase overhead.",
  measureLabel: "Step latency & free-fall error",
  requiredCapabilities: ["rigid-body-3d"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 30,
  steadySteps: 300,
  visualSteps: 240,
  camera: {
    id: "overview",
    label: "Overview",
    projection: "perspective",
    position: [130, 80, 140],
    target: [75, 40, 10],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() over 2,000 dynamic spheres (canSleep=false) with rendering and diagnostics disabled.",
  tolerances: [
    { id: "finite-state", label: "All 2,000 bodies finite", expected: "0 non-finite" },
    { id: "downward-fall", label: "Monotonic downward fall", expected: "meanDeltaY < -1.0 m", unit: "m" },
    { id: "free-fall-y-err", label: "Free-fall Y error (matched)", expected: "< 0.5 m", unit: "m" },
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
  },
  accuracyLadder: buildStandardLadder({
    gravity: [0, -9.81, 0],
    dt: 1 / 60,
    allowSleeping: false,
    linearDamping: 0,
    angularDamping: 0,
  }),
  setup(world: AdapterWorld, ctx: WorkloadSetupContext): WorkloadState {
    const count = 2000;
    const bodyIds: number[] = [];
    const visuals: VisualBodyDescriptor[] = [];
    const initialY: number[] = [];
    const damping = ctx.profile === "defaults" ? undefined : 0;

    for (let i = 0; i < count; i++) {
      const id = i + 1;
      const x = (i % 50) * 3.0;
      const y = Math.floor(i / 50) * 3.0;
      const z = (i % 7) * 3.0;
      world.createBody({
        id,
        type: "dynamic",
        shape: "sphere",
        position: [x, y, z],
        radius: 0.5,
        mass: 1.0,
        canSleep: false,
        linearDamping: damping,
        angularDamping: damping,
      });
      bodyIds.push(id);
      initialY.push(y);
      visuals.push({
        id,
        type: "dynamic",
        shape: "sphere",
        radius: 0.5,
        colorHex: 0x38bdf8,
      });
    }
    return {
      bodyIds,
      dynamicBodyIds: bodyIds,
      visuals,
      meta: { initialY, dt: ctx.dt },
    };
  },
  validateInitialState(world, state): InvariantResult[] {
    const countOk = world.getBodyCount() === 2000;
    const finite = checkAllAdapterBodiesFinite(world, state.bodyIds, 0);
    return [
      {
        id: "initial-count",
        label: "Initial body count",
        passed: countOk,
        step: 0,
        observed: world.getBodyCount(),
        expected: "2000 bodies",
      },
      finite,
    ];
  },
  measure(world, state, step): Record<string, number> {
    const initialY = state.meta.initialY as number[];
    const dt = (state.meta.dt as number) || 1 / 60;
    const t = step * dt;
    // Semi-implicit Euler exact displacement: sum_{k=1..step} (-g * k * dt) * dt = -0.5 * g * dt^2 * step * (step + 1)
    const expectedDrop = 0.5 * 9.81 * t * t;
    let maxYErr = 0;
    let sumDeltaY = 0;
    for (let i = 0; i < state.bodyIds.length; i++) {
      const p = world.getBodyPose(state.bodyIds[i]);
      if (!p) continue;
      const deltaY = p.y - initialY[i];
      sumDeltaY += deltaY;
      const err = Math.abs(p.y - (initialY[i] - expectedDrop));
      if (err > maxYErr) maxYErr = err;
    }
    return {
      bodyCount: world.getBodyCount(),
      activeBodies: world.getActiveBodyCount(),
      sleepingBodies: world.getSleepingBodyCount(),
      meanDeltaYM: sumDeltaY / Math.max(1, state.bodyIds.length),
      freeFallMaxYErrorM: maxYErr,
    };
  },
  evaluateFidelity(world, state, measurements, step, profile): InvariantResult[] {
    const finite = checkAllAdapterBodiesFinite(world, state.bodyIds, step);
    const meanDeltaY = measurements.meanDeltaYM ?? 0;
    const maxYErr = measurements.freeFallMaxYErrorM ?? Infinity;
    const fallingOk = step === 0 ? true : meanDeltaY < -1.0;
    const errOk = profile === "defaults" ? Number.isFinite(maxYErr) : maxYErr < 0.5;
    return [
      finite,
      {
        id: "downward-fall",
        label: "Monotonic downward fall",
        passed: fallingOk,
        step,
        observed: meanDeltaY,
        expected: "< -1.0 m",
        unit: "m",
      },
      {
        id: "free-fall-y-err",
        label:
          profile === "defaults"
            ? "Free-fall Y error (defaults finite check)"
            : "Free-fall max Y error",
        passed: errOk,
        step,
        observed: maxYErr,
        expected: profile === "defaults" ? "finite" : "< 0.5 m",
        unit: "m",
      },
    ];
  },
};

// ============================================================================
// 2. independent-collision-pairs
// ============================================================================
export const independentCollisionPairs: BenchmarkWorkloadDefinition = {
  id: "independent-collision-pairs",
  revision: 1,
  title: "Independent Collision Pairs (200 Islands)",
  category: "performance",
  summary:
    "200 spatially isolated static trays each holding 2 stacked dynamic boxes (600 bodies, 400 active contact manifolds across 200 disjoint islands).",
  measureLabel: "Step latency & island throughput",
  requiredCapabilities: ["rigid-body-3d"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 30,
  steadySteps: 240,
  visualSteps: 240,
  camera: {
    id: "overview",
    label: "Overview",
    projection: "perspective",
    position: [28, 22, 34],
    target: [0, 1, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() over 200 isolated static trays and 400 dynamic boxes (600 bodies total).",
  tolerances: [
    { id: "finite-state", label: "All 600 bodies finite", expected: "0 non-finite" },
    { id: "no-tunneling", label: "Zero floor tunneling", expected: "minY > -0.5 m", unit: "m" },
    { id: "bounded-speed", label: "Bounded box speed", expected: "maxSpeed < 50 m/s", unit: "m/s" },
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
  },
  accuracyLadder: buildStandardLadder({
    gravity: [0, -9.81, 0],
    dt: 1 / 60,
    allowSleeping: false,
    linearDamping: 0,
    angularDamping: 0,
  }),
  setup(world, ctx): WorkloadState {
    const bodyIds: number[] = [];
    const dynamicBodyIds: number[] = [];
    const visuals: VisualBodyDescriptor[] = [];
    const damping = ctx.profile === "defaults" ? undefined : 0;

    let nextId = 1;
    for (let gx = 0; gx < 20; gx++) {
      for (let gz = 0; gz < 10; gz++) {
        const cx = (gx - 9.5) * 4.0;
        const cz = (gz - 4.5) * 4.0;

        const trayId = nextId++;
        world.createBody({
          id: trayId,
          type: "fixed",
          shape: "box",
          position: [cx, -0.2, cz],
          size: [2.6, 0.4, 2.6],
          friction: 0.6,
          restitution: 0.0,
        });
        bodyIds.push(trayId);
        visuals.push({
          id: trayId,
          type: "fixed",
          shape: "box",
          size: [2.6, 0.4, 2.6],
          colorHex: 0x475569,
        });

        for (let level = 0; level < 2; level++) {
          const id = nextId++;
          const jx = (ctx.rng.next() - 0.5) * 0.06;
          const jz = (ctx.rng.next() - 0.5) * 0.06;
          world.createBody({
            id,
            type: "dynamic",
            shape: "box",
            position: [cx + jx, 0.4 + level * 0.82, cz + jz],
            size: [0.8, 0.8, 0.8],
            mass: 1.0,
            friction: 0.6,
            restitution: 0.0,
            canSleep: false,
            linearDamping: damping,
            angularDamping: damping,
          });
          bodyIds.push(id);
          dynamicBodyIds.push(id);
          visuals.push({
            id,
            type: "dynamic",
            shape: "box",
            size: [0.8, 0.8, 0.8],
            colorHex: level === 0 ? 0x38bdf8 : 0x818cf8,
          });
        }
      }
    }

    return { bodyIds, dynamicBodyIds, visuals, meta: { expectedManifolds: 400 } };
  },
  validateInitialState(world, state): InvariantResult[] {
    return [
      {
        id: "initial-count",
        label: "Initial body count",
        passed: world.getBodyCount() === 600,
        step: 0,
        observed: world.getBodyCount(),
        expected: "600 bodies",
      },
      checkAllAdapterBodiesFinite(world, state.bodyIds, 0),
    ];
  },
  measure(world, state): Record<string, number> {
    let minY = Infinity;
    let maxSpeed = 0;
    for (const id of state.dynamicBodyIds) {
      const p = world.getBodyPose(id);
      const v = world.getBodyVelocity(id);
      if (p && p.y < minY) minY = p.y;
      if (v) {
        const s = Math.hypot(v.vx, v.vy, v.vz);
        if (s > maxSpeed) maxSpeed = s;
      }
    }
    return {
      minYM: minY,
      maxSpeedMps: maxSpeed,
      activeBodies: world.getActiveBodyCount(),
      sleepingBodies: world.getSleepingBodyCount(),
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "no-tunneling",
        label: "Zero floor tunneling",
        passed: (measurements.minYM ?? -999) > -0.5,
        step,
        observed: measurements.minYM ?? -999,
        expected: "> -0.5 m",
        unit: "m",
      },
      {
        id: "bounded-speed",
        label: "Bounded box speed",
        passed: (measurements.maxSpeedMps ?? Infinity) < 50,
        step,
        observed: measurements.maxSpeedMps ?? Infinity,
        expected: "< 50 m/s",
        unit: "m/s",
      },
    ];
  },
};
