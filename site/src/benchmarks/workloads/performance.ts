import type {
  AdapterWorld,
  AdapterWorldConfig,
  EngineId,
} from "../../adapters/types.js";
import type { InvariantResult } from "../../scenarios/types.js";
import type {
  BenchmarkProfile,
  BenchmarkWorkloadDefinition,
  SolverTuningCandidate,
  VisualBodyDescriptor,
  VisualSpringDescriptor,
  WorkloadSetupContext,
  WorkloadState,
} from "../types.js";

export function checkAllAdapterBodiesFinite(
  world: AdapterWorld,
  bodyIds: number[],
  step: number,
): InvariantResult {
  let nonFinite = 0;
  let firstBad: number | undefined;
  for (const id of bodyIds) {
    const p = world.getBodyPose(id);
    const v = world.getBodyVelocity(id);
    const ok =
      p !== null &&
      v !== null &&
      Number.isFinite(p.x) &&
      Number.isFinite(p.y) &&
      Number.isFinite(p.z) &&
      Number.isFinite(p.qx) &&
      Number.isFinite(p.qy) &&
      Number.isFinite(p.qz) &&
      Number.isFinite(p.qw) &&
      Number.isFinite(v.vx) &&
      Number.isFinite(v.vy) &&
      Number.isFinite(v.vz) &&
      Number.isFinite(v.wx) &&
      Number.isFinite(v.wy) &&
      Number.isFinite(v.wz);
    if (!ok) {
      nonFinite++;
      if (firstBad === undefined) firstBad = id;
    }
  }
  return {
    id: "finite-state",
    label: "All body states finite",
    passed: nonFinite === 0,
    step,
    observed: nonFinite,
    expected: "0 non-finite bodies",
    bodyId: firstBad,
    message:
      nonFinite === 0
        ? `All ${bodyIds.length} bodies finite.`
        : `${nonFinite} body(ies) produced non-finite state.`,
  };
}

export function buildStandardLadder(
  base: Partial<AdapterWorldConfig>,
): Record<EngineId, SolverTuningCandidate[]> {
  return {
    gearbox3d: [
      {
        id: "gb-4v-2p-1s",
        label: "4 vel / 2 pos / 1 sub",
        config: {
          ...base,
          velocityIterations: 4,
          positionIterations: 2,
          substeps: 1,
        },
      },
      {
        id: "gb-8v-3p-1s",
        label: "8 vel / 3 pos / 1 sub",
        config: {
          ...base,
          velocityIterations: 8,
          positionIterations: 3,
          substeps: 1,
        },
      },
      {
        id: "gb-16v-6p-1s",
        label: "16 vel / 6 pos / 1 sub",
        config: {
          ...base,
          velocityIterations: 16,
          positionIterations: 6,
          substeps: 1,
        },
      },
      {
        id: "gb-16v-6p-2s",
        label: "16 vel / 6 pos / 2 sub",
        config: {
          ...base,
          velocityIterations: 16,
          positionIterations: 6,
          substeps: 2,
        },
      },
    ],
    rapier3d: [
      {
        id: "rp-2i-1s",
        label: "2 iters / 1 sub",
        config: { ...base, velocityIterations: 2, substeps: 1 },
      },
      {
        id: "rp-4i-1s",
        label: "4 iters / 1 sub",
        config: { ...base, velocityIterations: 4, substeps: 1 },
      },
      {
        id: "rp-8i-1s",
        label: "8 iters / 1 sub",
        config: { ...base, velocityIterations: 8, substeps: 1 },
      },
      {
        id: "rp-12i-2s",
        label: "12 iters / 2 sub",
        config: { ...base, velocityIterations: 12, substeps: 2 },
      },
    ],
    jolt: [
      {
        id: "jl-4v-1p-1s",
        label: "4 vel / 1 pos / 1 sub",
        config: {
          ...base,
          velocityIterations: 4,
          positionIterations: 1,
          substeps: 1,
        },
      },
      {
        id: "jl-10v-2p-1s",
        label: "10 vel / 2 pos / 1 sub",
        config: {
          ...base,
          velocityIterations: 10,
          positionIterations: 2,
          substeps: 1,
        },
      },
      {
        id: "jl-16v-4p-1s",
        label: "16 vel / 4 pos / 1 sub",
        config: {
          ...base,
          velocityIterations: 16,
          positionIterations: 4,
          substeps: 1,
        },
      },
      {
        id: "jl-16v-4p-2s",
        label: "16 vel / 4 pos / 2 sub",
        config: {
          ...base,
          velocityIterations: 16,
          positionIterations: 4,
          substeps: 2,
        },
      },
    ],
  };
}

// ============================================================================
// 1. separated-free-fall
// ============================================================================
const separatedFreeFall: BenchmarkWorkloadDefinition = {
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
const independentCollisionPairs: BenchmarkWorkloadDefinition = {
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

// ============================================================================
// 3. dense-sphere-pile
// ============================================================================
const denseSpherePile: BenchmarkWorkloadDefinition = {
  id: "dense-sphere-pile",
  revision: 1,
  title: "Dense Sphere Pile (300 Spheres)",
  category: "performance",
  summary:
    "300 seeded spheres dropped into an open-top 8×8 m static bin with sleeping enabled, testing dense multi-body contact broadphase, solver, and sleep stabilization.",
  measureLabel: "Step latency & containment",
  requiredCapabilities: ["rigid-body-3d"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 30,
  steadySteps: 300,
  visualSteps: 300,
  camera: {
    id: "overview",
    label: "Overview",
    projection: "perspective",
    position: [13, 11, 13],
    target: [0, 3, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() over 300 spheres + 5 static bin walls (canSleep=true).",
  tolerances: [
    { id: "finite-state", label: "All 300 spheres finite", expected: "0 non-finite" },
    { id: "containment", label: "Contained fraction", expected: ">= 0.98" },
    { id: "bounded-speed", label: "Max sphere speed", expected: "< 60 m/s", unit: "m/s" },
  ],
  matchedWorkloadConfig: {
    gravity: [0, -9.81, 0],
    dt: 1 / 60,
    velocityIterations: 8,
    positionIterations: 3,
    substeps: 1,
    allowSleeping: true,
    linearDamping: 0,
    angularDamping: 0,
  },
  accuracyLadder: buildStandardLadder({
    gravity: [0, -9.81, 0],
    dt: 1 / 60,
    allowSleeping: true,
    linearDamping: 0,
    angularDamping: 0,
  }),
  setup(world, ctx): WorkloadState {
    const bodyIds: number[] = [];
    const dynamicBodyIds: number[] = [];
    const visuals: VisualBodyDescriptor[] = [];
    const damping = ctx.profile === "defaults" ? undefined : 0;

    // Bin: 8x8 interior, walls 0.5 thick, 9m tall
    const binParts: Array<{
      id: number;
      pos: [number, number, number];
      size: [number, number, number];
    }> = [
      { id: 1, pos: [0, -0.25, 0], size: [9.0, 0.5, 9.0] },
      { id: 2, pos: [-4.25, 4.5, 0], size: [0.5, 9.0, 9.0] },
      { id: 3, pos: [4.25, 4.5, 0], size: [0.5, 9.0, 9.0] },
      { id: 4, pos: [0, 4.5, -4.25], size: [8.0, 9.0, 0.5] },
      { id: 5, pos: [0, 4.5, 4.25], size: [8.0, 9.0, 0.5] },
    ];
    for (const part of binParts) {
      world.createBody({
        id: part.id,
        type: "fixed",
        shape: "box",
        position: part.pos,
        size: part.size,
        friction: 0.5,
        restitution: 0.15,
      });
      bodyIds.push(part.id);
      visuals.push({
        id: part.id,
        type: "fixed",
        shape: "box",
        size: part.size,
        colorHex: 0x475569,
      });
    }

    const r = 0.42;
    const cols = 6;
    const depth = 6;
    const spacing = 1.05;
    for (let i = 0; i < 300; i++) {
      const id = 100 + i;
      const gx = i % cols;
      const gz = Math.floor(i / cols) % depth;
      const gy = Math.floor(i / (cols * depth));
      const x = (gx - (cols - 1) * 0.5) * spacing + (ctx.rng.next() - 0.5) * 0.12;
      const z = (gz - (depth - 1) * 0.5) * spacing + (ctx.rng.next() - 0.5) * 0.12;
      const y = 0.8 + gy * 0.96 + (ctx.rng.next() - 0.5) * 0.05;
      world.createBody({
        id,
        type: "dynamic",
        shape: "sphere",
        position: [x, y, z],
        radius: r,
        mass: 1.0,
        friction: 0.5,
        restitution: 0.15,
        canSleep: true,
        linearDamping: damping,
        angularDamping: damping,
      });
      bodyIds.push(id);
      dynamicBodyIds.push(id);
      visuals.push({
        id,
        type: "dynamic",
        shape: "sphere",
        radius: r,
        colorHex: i % 2 === 0 ? 0x38bdf8 : 0xf59e0b,
      });
    }

    return { bodyIds, dynamicBodyIds, visuals, meta: {} };
  },
  validateInitialState(world, state): InvariantResult[] {
    return [
      {
        id: "initial-count",
        label: "Initial body count",
        passed: world.getBodyCount() === 305,
        step: 0,
        observed: world.getBodyCount(),
        expected: "305 bodies (5 walls + 300 spheres)",
      },
      checkAllAdapterBodiesFinite(world, state.bodyIds, 0),
    ];
  },
  measure(world, state): Record<string, number> {
    let contained = 0;
    let maxY = 0;
    let maxSpeed = 0;
    for (const id of state.dynamicBodyIds) {
      const p = world.getBodyPose(id);
      const v = world.getBodyVelocity(id);
      if (p) {
        if (Math.abs(p.x) <= 4.6 && Math.abs(p.z) <= 4.6 && p.y > -1.0) {
          contained++;
        }
        if (p.y > maxY) maxY = p.y;
      }
      if (v) {
        const s = Math.hypot(v.vx, v.vy, v.vz);
        if (s > maxSpeed) maxSpeed = s;
      }
    }
    return {
      containedFraction: contained / Math.max(1, state.dynamicBodyIds.length),
      pileHeightM: maxY,
      maxSpeedMps: maxSpeed,
      activeBodies: world.getActiveBodyCount(),
      sleepingBodies: world.getSleepingBodyCount(),
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "containment",
        label: "Contained fraction",
        passed: (measurements.containedFraction ?? 0) >= 0.98,
        step,
        observed: measurements.containedFraction ?? 0,
        expected: ">= 0.98",
      },
      {
        id: "bounded-speed",
        label: "Max sphere speed",
        passed: (measurements.maxSpeedMps ?? Infinity) < 60,
        step,
        observed: measurements.maxSpeedMps ?? Infinity,
        expected: "< 60 m/s",
        unit: "m/s",
      },
    ];
  },
};

// ============================================================================
// 4. box-pyramid
// ============================================================================
const boxPyramid: BenchmarkWorkloadDefinition = {
  id: "box-pyramid",
  revision: 1,
  title: "Box Pyramid (110 Stacked Boxes)",
  category: "performance",
  summary:
    "Two parallel 10-row 2D pyramids of unit boxes (110 dynamic boxes, canSleep=false) stressing deep stacked box-box contact convergence.",
  measureLabel: "Step latency & apex stability",
  requiredCapabilities: ["rigid-body-3d"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 30,
  steadySteps: 240,
  visualSteps: 240,
  camera: {
    id: "front",
    label: "Front 3/4",
    projection: "perspective",
    position: [0, 8, 22],
    target: [0, 4.5, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() over 2 parallel 10-row pyramids (110 dynamic boxes + static floor).",
  tolerances: [
    { id: "finite-state", label: "All boxes finite", expected: "0 non-finite" },
    { id: "apex-height", label: "Apex height preserved", expected: "apexY > 8.5 m", unit: "m" },
    { id: "no-floor-penetration", label: "Min box Y above floor", expected: "minY > 0.2 m", unit: "m" },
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
    const bodyIds: number[] = [];
    const dynamicBodyIds: number[] = [];
    const apexIds: number[] = [];
    const initialZ = new Map<number, number>();
    const visuals: VisualBodyDescriptor[] = [];
    const damping = ctx.profile === "defaults" ? undefined : 0;

    world.createBody({
      id: 1,
      type: "fixed",
      shape: "plane",
      position: [0, 0, 0],
      normal: [0, 1, 0],
      friction: 0.6,
      restitution: 0,
    });
    bodyIds.push(1);
    visuals.push({
      id: 1,
      type: "fixed",
      shape: "plane",
      normal: [0, 1, 0],
      colorHex: 0x334155,
    });

    let nextId = 10;
    const rows = 10;
    for (const zOff of [-3.0, 3.0]) {
      for (let row = 0; row < rows; row++) {
        const count = rows - row;
        const y = 0.5 + row * 1.0;
        for (let c = 0; c < count; c++) {
          const id = nextId++;
          const x = (c - (count - 1) * 0.5) * 1.04;
          world.createBody({
            id,
            type: "dynamic",
            shape: "box",
            position: [x, y, zOff],
            size: [1, 1, 1],
            mass: 1.0,
            friction: 0.6,
            restitution: 0,
            canSleep: false,
            linearDamping: damping,
            angularDamping: damping,
          });
          bodyIds.push(id);
          dynamicBodyIds.push(id);
          initialZ.set(id, zOff);
          if (row === rows - 1) apexIds.push(id);
          visuals.push({
            id,
            type: "dynamic",
            shape: "box",
            size: [1, 1, 1],
            colorHex: row % 2 === 0 ? 0x38bdf8 : 0x60a5fa,
          });
        }
      }
    }

    return {
      bodyIds,
      dynamicBodyIds,
      visuals,
      meta: { apexIds, initialZ, nominalApexY: 9.5 },
    };
  },
  validateInitialState(world, state): InvariantResult[] {
    return [
      {
        id: "initial-count",
        label: "Initial body count",
        passed: world.getBodyCount() === 111,
        step: 0,
        observed: world.getBodyCount(),
        expected: "111 bodies (1 floor + 110 boxes)",
      },
      checkAllAdapterBodiesFinite(world, state.bodyIds, 0),
    ];
  },
  measure(world, state): Record<string, number> {
    const apexIds = state.meta.apexIds as number[];
    const initialZ = state.meta.initialZ as Map<number, number>;
    let apexY = Infinity;
    for (const id of apexIds) {
      const p = world.getBodyPose(id);
      if (p && p.y < apexY) apexY = p.y;
    }
    let minY = Infinity;
    let maxLateralDrift = 0;
    for (const id of state.dynamicBodyIds) {
      const p = world.getBodyPose(id);
      if (!p) continue;
      if (p.y < minY) minY = p.y;
      const z0 = initialZ.get(id) ?? 0;
      const dz = Math.abs(p.z - z0);
      if (dz > maxLateralDrift) maxLateralDrift = dz;
    }
    return {
      apexYM: apexY,
      apexHeightErrorM: Math.abs(apexY - 9.5),
      minYM: minY,
      maxLateralDriftM: maxLateralDrift,
      activeBodies: world.getActiveBodyCount(),
      sleepingBodies: world.getSleepingBodyCount(),
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "apex-height",
        label: "Apex height preserved",
        passed: (measurements.apexYM ?? 0) > 8.5,
        step,
        observed: measurements.apexYM ?? 0,
        expected: "> 8.5 m",
        unit: "m",
      },
      {
        id: "no-floor-penetration",
        label: "Min box Y above floor",
        passed: (measurements.minYM ?? 0) > 0.2,
        step,
        observed: measurements.minYM ?? 0,
        expected: "> 0.2 m",
        unit: "m",
      },
    ];
  },
};

// ============================================================================
// 5. spring-lattice
// ============================================================================
const springLattice: BenchmarkWorkloadDefinition = {
  id: "spring-lattice",
  revision: 1,
  title: "Spring Lattice (8×8, 210 Springs)",
  category: "performance",
  summary:
    "Suspended 8×8 lattice (8 fixed top anchors + 56 dynamic spheres) linked by 210 structural & shear springs (f=4 Hz, ζ=0.35) testing soft-constraint solver scaling.",
  measureLabel: "Step latency & spring stretch",
  requiredCapabilities: ["rigid-body-3d", "joints-spring"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 30,
  steadySteps: 240,
  visualSteps: 240,
  camera: {
    id: "front",
    label: "Front",
    projection: "perspective",
    position: [0, 6, 15],
    target: [0, 5.5, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() over 64 bodies connected by 210 soft spring constraints.",
  tolerances: [
    { id: "finite-state", label: "All 64 bodies finite", expected: "0 non-finite" },
    { id: "min-y", label: "Lattice supported", expected: "minY > -15 m", unit: "m" },
    { id: "max-stretch", label: "Bounded spring stretch", expected: "maxStretchRatio < 3.0" },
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
    const rows = 8;
    const cols = 8;
    const spacing = 1.0;
    const bodyIds: number[] = [];
    const dynamicBodyIds: number[] = [];
    const visuals: VisualBodyDescriptor[] = [];
    const springs: VisualSpringDescriptor[] = [];
    const springPairs: Array<{ a: number; b: number; rest: number }> = [];
    const damping = ctx.profile === "defaults" ? undefined : 0;

    const idAt = (r: number, c: number) => 1 + r * cols + c;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const id = idAt(r, c);
        const x = (c - (cols - 1) * 0.5) * spacing;
        const y = 10.0 - r * spacing;
        const z = r === 0 ? 0 : (ctx.rng.next() - 0.5) * 0.04;
        const isAnchor = r === 0;
        world.createBody({
          id,
          type: isAnchor ? "fixed" : "dynamic",
          shape: "sphere",
          position: [x, y, z],
          radius: 0.25,
          mass: isAnchor ? undefined : 1.0,
          canSleep: false,
          linearDamping: isAnchor ? undefined : damping,
          angularDamping: isAnchor ? undefined : damping,
        });
        bodyIds.push(id);
        if (!isAnchor) dynamicBodyIds.push(id);
        visuals.push({
          id,
          type: isAnchor ? "fixed" : "dynamic",
          shape: "sphere",
          radius: 0.25,
          colorHex: isAnchor ? 0xf59e0b : 0x38bdf8,
        });
      }
    }

    let jointId = 1;
    const addSpring = (a: number, b: number, rest: number) => {
      world.createJoint({
        id: jointId++,
        type: "spring",
        bodyAId: a,
        bodyBId: b,
        anchorA: [0, 0, 0],
        anchorB: [0, 0, 0],
        length: rest,
        frequencyHz: 4.0,
        dampingRatio: 0.35,
      });
      springPairs.push({ a, b, rest });
      springs.push({ bodyAId: a, bodyBId: b, colorHex: 0x94a3b8 });
    };

    // Structural horizontal (rows 1..7 -> 7*7 = 49)
    for (let r = 1; r < rows; r++) {
      for (let c = 0; c < cols - 1; c++) {
        addSpring(idAt(r, c), idAt(r, c + 1), spacing);
      }
    }
    // Structural vertical (rows 0..6 -> 7*8 = 56)
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols; c++) {
        addSpring(idAt(r, c), idAt(r + 1, c), spacing);
      }
    }
    // Shear diagonals (rows 0..6 -> 7*7*2 = 98)
    const diag = spacing * Math.SQRT2;
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        addSpring(idAt(r, c), idAt(r + 1, c + 1), diag);
        addSpring(idAt(r, c + 1), idAt(r + 1, c), diag);
      }
    }
    // 7 reinforcement vertical 2-hop springs from row 0 anchors to row 2 (49+56+98+7 = 210 springs, zero fixed-fixed)
    for (let c = 0; c < 7; c++) {
      addSpring(idAt(0, c), idAt(2, c), spacing * 2);
    }

    return {
      bodyIds,
      dynamicBodyIds,
      visuals,
      springs,
      meta: { springPairs, springCount: springPairs.length },
    };
  },
  validateInitialState(world, state): InvariantResult[] {
    const springCount = (state.meta.springCount as number) ?? 0;
    return [
      {
        id: "initial-count",
        label: "Initial body & spring counts",
        passed: world.getBodyCount() === 64 && springCount === 210,
        step: 0,
        observed: springCount,
        expected: "64 bodies, 210 springs",
      },
      checkAllAdapterBodiesFinite(world, state.bodyIds, 0),
    ];
  },
  measure(world, state): Record<string, number> {
    const springPairs = state.meta.springPairs as Array<{
      a: number;
      b: number;
      rest: number;
    }>;
    let minY = Infinity;
    for (const id of state.dynamicBodyIds) {
      const p = world.getBodyPose(id);
      if (p && p.y < minY) minY = p.y;
    }
    let sumRatio = 0;
    let maxRatio = 0;
    for (const sp of springPairs) {
      const pa = world.getBodyPose(sp.a);
      const pb = world.getBodyPose(sp.b);
      if (!pa || !pb) continue;
      const dist = Math.hypot(pb.x - pa.x, pb.y - pa.y, pb.z - pa.z);
      const ratio = dist / Math.max(1e-6, sp.rest);
      sumRatio += ratio;
      if (ratio > maxRatio) maxRatio = ratio;
    }
    return {
      minYM: minY,
      meanStretchRatio: sumRatio / Math.max(1, springPairs.length),
      maxStretchRatio: maxRatio,
      springCount: springPairs.length,
      activeBodies: world.getActiveBodyCount(),
      sleepingBodies: world.getSleepingBodyCount(),
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "min-y",
        label: "Lattice supported",
        passed: (measurements.minYM ?? -999) > -15,
        step,
        observed: measurements.minYM ?? -999,
        expected: "> -15 m",
        unit: "m",
      },
      {
        id: "max-stretch",
        label: "Bounded spring stretch",
        passed: (measurements.maxStretchRatio ?? Infinity) < 3.0,
        step,
        observed: measurements.maxStretchRatio ?? Infinity,
        expected: "< 3.0",
      },
    ];
  },
};

// ============================================================================
// 6. batched-spatial-queries
// ============================================================================
interface QueryBatchSpec {
  rays: Array<[number, number, number, number, number, number]>;
  aabbs: Array<[number, number, number, number, number, number]>;
  radii: Array<[number, number, number, number]>;
  radiusBatchQueries: Array<{ x: number; y: number; z: number; radius: number }>;
  gtRayHits: Array<{
    ray: [number, number, number, number, number, number];
    expectedBodyId: number | null;
  }>;
  gtAabbProbes: Array<{
    aabb: [number, number, number, number, number, number];
    expectedBodyId: number | null;
  }>;
  gtRadiusProbes: Array<{
    sphere: [number, number, number, number];
    expectedBodyId: number | null;
  }>;
}

const batchedSpatialQueries: BenchmarkWorkloadDefinition = {
  id: "batched-spatial-queries",
  revision: 1,
  title: "Spatial Query Batch (1,000 Queries)",
  category: "performance",
  summary:
    "400 seeded 3D primitives stepped once to build the BVH, followed by timed batches of 1,000 deterministic spatial queries (500 raycasts + 250 AABB + 250 radius) plus 20 analytical ground-truth probes.",
  measureLabel: "Queries/sec & ground-truth accuracy",
  requiredCapabilities: ["rigid-body-3d", "spatial-queries"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 10,
  steadySteps: 60,
  visualSteps: 60,
  camera: {
    id: "overview",
    label: "Overview",
    projection: "perspective",
    position: [32, 22, 34],
    target: [0, 5, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around executing 1,000 spatial queries (500 raycast + 250 AABB + 250 radius) after 1 BVH-build step. Gearbox3D uses native queryRadiusBatch + zero-copy queryAABB/raycast; Rapier 3D and Jolt WASM run per-query JS loops over native query APIs.",
  describeTimingBoundary(engineId: EngineId): string {
    if (engineId === "gearbox3d") {
      return "Timed strictly around 1,000 spatial queries after 1 BVH-build step: Gearbox3D native queryRadiusBatch (250 radius) + zero-copy queryAABB (250) + raycast (500).";
    }
    if (engineId === "rapier3d") {
      return "Timed strictly around 1,000 spatial queries after 1 BVH-build step: per-query JS loop over Rapier 3D native query APIs (500 castRayAndGetNormal + 250 collidersWithAabbIntersectingAabb + 250 intersectionsWithShape).";
    }
    return "Timed strictly around 1,000 spatial queries after 1 BVH-build step: per-query JS loop over Jolt WASM native NarrowPhaseQuery APIs (500 CastRay + 250 CollideShape box + 250 CollideShape sphere).";
  },
  tolerances: [
    {
      id: "ground-truth-accuracy",
      label: "Analytical ground-truth probe accuracy",
      expected: "100%",
      unit: "%",
    },
    { id: "finite-hits", label: "Finite query hit counts", expected: "> 0 finite hits" },
  ],
  matchedWorkloadConfig: {
    gravity: [0, 0, 0],
    dt: 1 / 60,
    velocityIterations: 4,
    positionIterations: 2,
    substeps: 1,
    allowSleeping: false,
    linearDamping: 0,
    angularDamping: 0,
  },
  accuracyLadder: buildStandardLadder({
    gravity: [0, 0, 0],
    dt: 1 / 60,
    allowSleeping: false,
  }),
  setup(world, ctx): WorkloadState {
    const bodyIds: number[] = [];
    const visuals: VisualBodyDescriptor[] = [];

    // 390 seeded bodies inside [-20, 20] x [0.5, 11.5] x [-20, 20]
    for (let i = 0; i < 390; i++) {
      const id = i + 1;
      const x = (ctx.rng.next() * 2 - 1) * 19.0;
      const y = 0.8 + ctx.rng.next() * 10.4;
      const z = (ctx.rng.next() * 2 - 1) * 19.0;
      const kind = i % 3;
      if (kind === 0) {
        const r = 0.35 + ctx.rng.next() * 0.45;
        world.createBody({
          id,
          type: "fixed",
          shape: "sphere",
          position: [x, y, z],
          radius: r,
        });
        visuals.push({ id, type: "fixed", shape: "sphere", radius: r, colorHex: 0x38bdf8 });
      } else if (kind === 1) {
        const s = 0.6 + ctx.rng.next() * 0.7;
        world.createBody({
          id,
          type: "fixed",
          shape: "box",
          position: [x, y, z],
          size: [s, s, s],
        });
        visuals.push({ id, type: "fixed", shape: "box", size: [s, s, s], colorHex: 0x818cf8 });
      } else {
        const r = 0.3 + ctx.rng.next() * 0.25;
        const hh = 0.4 + ctx.rng.next() * 0.4;
        world.createBody({
          id,
          type: "fixed",
          shape: "capsule",
          position: [x, y, z],
          radius: r,
          halfHeight: hh,
        });
        visuals.push({
          id,
          type: "fixed",
          shape: "capsule",
          radius: r,
          halfHeight: hh,
          colorHex: 0x34d399,
        });
      }
      bodyIds.push(id);
    }

    // 10 well-separated analytical ground-truth spheres at x = 35 + k*5, y = 5, z = 0, r = 0.8
    const gtRayHits: QueryBatchSpec["gtRayHits"] = [];
    const gtAabbProbes: QueryBatchSpec["gtAabbProbes"] = [];
    const gtRadiusProbes: QueryBatchSpec["gtRadiusProbes"] = [];

    for (let k = 0; k < 10; k++) {
      const id = 391 + k;
      const cx = 35 + k * 5;
      const cy = 5;
      const cz = 0;
      world.createBody({
        id,
        type: "fixed",
        shape: "sphere",
        position: [cx, cy, cz],
        radius: 0.8,
      });
      bodyIds.push(id);
      visuals.push({ id, type: "fixed", shape: "sphere", radius: 0.8, colorHex: 0xf59e0b });

      // 8 raycast ground-truth probes (4 hits + 4 misses)
      if (k < 4) {
        gtRayHits.push({ ray: [cx, cy + 3, cz, cx, cy - 3, cz], expectedBodyId: id });
        gtRayHits.push({ ray: [cx, cy + 3, 12, cx, cy - 3, 12], expectedBodyId: null });
      }
      // 6 AABB ground-truth probes (3 hits + 3 misses)
      if (k >= 4 && k < 7) {
        gtAabbProbes.push({
          aabb: [cx - 0.3, cy - 0.3, cz - 0.3, cx + 0.3, cy + 0.3, cz + 0.3],
          expectedBodyId: id,
        });
        gtAabbProbes.push({
          aabb: [cx - 0.3, cy - 0.3, 12 - 0.3, cx + 0.3, cy + 0.3, 12 + 0.3],
          expectedBodyId: null,
        });
      }
      // 6 radius ground-truth probes (3 hits + 3 misses)
      if (k >= 7) {
        gtRadiusProbes.push({ sphere: [cx, cy, cz, 0.5], expectedBodyId: id });
        gtRadiusProbes.push({ sphere: [cx, cy, 12, 0.5], expectedBodyId: null });
      }
    }

    // Build broadphase / BVH with 1 step
    world.step();

    // Generate 1,000 deterministic timed queries (500 raycasts + 250 AABB + 250 radius)
    const rays: QueryBatchSpec["rays"] = [];
    for (let i = 0; i < 500; i++) {
      const x1 = (ctx.rng.next() * 2 - 1) * 22;
      const y1 = 1 + ctx.rng.next() * 11;
      const z1 = (ctx.rng.next() * 2 - 1) * 22;
      const dx = (ctx.rng.next() * 2 - 1) * 18;
      const dy = (ctx.rng.next() * 2 - 1) * 6;
      const dz = (ctx.rng.next() * 2 - 1) * 18;
      rays.push([x1, y1, z1, x1 + dx, y1 + dy, z1 + dz]);
    }
    const aabbs: QueryBatchSpec["aabbs"] = [];
    for (let i = 0; i < 250; i++) {
      const cx = (ctx.rng.next() * 2 - 1) * 18;
      const cy = 1 + ctx.rng.next() * 10;
      const cz = (ctx.rng.next() * 2 - 1) * 18;
      const h = 1.0 + ctx.rng.next() * 2.0;
      aabbs.push([cx - h, cy - h, cz - h, cx + h, cy + h, cz + h]);
    }
    const radii: QueryBatchSpec["radii"] = [];
    const radiusBatchQueries: QueryBatchSpec["radiusBatchQueries"] = [];
    for (let i = 0; i < 250; i++) {
      const cx = (ctx.rng.next() * 2 - 1) * 18;
      const cy = 1 + ctx.rng.next() * 10;
      const cz = (ctx.rng.next() * 2 - 1) * 18;
      const rad = 1.0 + ctx.rng.next() * 2.5;
      radii.push([cx, cy, cz, rad]);
      radiusBatchQueries.push({ x: cx, y: cy, z: cz, radius: rad });
    }

    const batchSpec: QueryBatchSpec = {
      rays,
      aabbs,
      radii,
      radiusBatchQueries,
      gtRayHits,
      gtAabbProbes,
      gtRadiusProbes,
    };

    return {
      bodyIds,
      dynamicBodyIds: [],
      visuals,
      meta: {
        batchSpec,
        useNativeRadiusBatch: ctx.engineId === "gearbox3d",
        totalHits: 0,
        batchesRun: 0,
      },
    };
  },
  validateInitialState(world, state): InvariantResult[] {
    return [
      {
        id: "initial-count",
        label: "Initial scene bodies",
        passed: world.getBodyCount() === 400,
        step: 0,
        observed: world.getBodyCount(),
        expected: "400 bodies",
      },
      checkAllAdapterBodiesFinite(world, state.bodyIds, 0),
    ];
  },
  runStep(world, state): void {
    const spec = state.meta.batchSpec as QueryBatchSpec;
    let hits = 0;
    for (let i = 0; i < spec.rays.length; i++) {
      const r = spec.rays[i];
      if (world.raycast(r[0], r[1], r[2], r[3], r[4], r[5]) !== null) {
        hits++;
      }
    }
    for (let i = 0; i < spec.aabbs.length; i++) {
      const a = spec.aabbs[i];
      hits += world.queryAABB(a[0], a[1], a[2], a[3], a[4], a[5]).length;
    }
    if (state.meta.useNativeRadiusBatch) {
      const batchHits = world.queryRadiusBatch(spec.radiusBatchQueries);
      for (let i = 0; i < batchHits.length; i++) {
        hits += batchHits[i].length;
      }
    } else {
      for (let i = 0; i < spec.radii.length; i++) {
        const s = spec.radii[i];
        hits += world.queryRadius(s[0], s[1], s[2], s[3]).length;
      }
    }
    state.meta.totalHits = ((state.meta.totalHits as number) ?? 0) + hits;
    state.meta.batchesRun = ((state.meta.batchesRun as number) ?? 0) + 1;
  },
  measure(world, state): Record<string, number> {
    const spec = state.meta.batchSpec as QueryBatchSpec;
    let correct = 0;
    const totalProbes =
      spec.gtRayHits.length + spec.gtAabbProbes.length + spec.gtRadiusProbes.length;

    for (const p of spec.gtRayHits) {
      const hit = world.raycast(
        p.ray[0],
        p.ray[1],
        p.ray[2],
        p.ray[3],
        p.ray[4],
        p.ray[5],
      );
      if (p.expectedBodyId === null) {
        if (hit === null) correct++;
      } else if (hit && hit.bodyId === p.expectedBodyId) {
        correct++;
      }
    }
    for (const p of spec.gtAabbProbes) {
      const res = world.queryAABB(
        p.aabb[0],
        p.aabb[1],
        p.aabb[2],
        p.aabb[3],
        p.aabb[4],
        p.aabb[5],
      );
      if (p.expectedBodyId === null) {
        if (res.length === 0) correct++;
      } else if (res.includes(p.expectedBodyId)) {
        correct++;
      }
    }
    if (state.meta.useNativeRadiusBatch) {
      const batchRes = world.queryRadiusBatch(
        spec.gtRadiusProbes.map((p) => ({
          x: p.sphere[0],
          y: p.sphere[1],
          z: p.sphere[2],
          radius: p.sphere[3],
        })),
      );
      for (let i = 0; i < spec.gtRadiusProbes.length; i++) {
        const p = spec.gtRadiusProbes[i];
        const res = batchRes[i] ?? [];
        if (p.expectedBodyId === null) {
          if (res.length === 0) correct++;
        } else if (res.includes(p.expectedBodyId)) {
          correct++;
        }
      }
    } else {
      for (const p of spec.gtRadiusProbes) {
        const res = world.queryRadius(
          p.sphere[0],
          p.sphere[1],
          p.sphere[2],
          p.sphere[3],
        );
        if (p.expectedBodyId === null) {
          if (res.length === 0) correct++;
        } else if (res.includes(p.expectedBodyId)) {
          correct++;
        }
      }
    }

    return {
      groundTruthAccuracyPct: (correct / Math.max(1, totalProbes)) * 100,
      groundTruthCorrect: correct,
      groundTruthTotal: totalProbes,
      totalHits: (state.meta.totalHits as number) ?? 0,
      queriesPerBatch: 1000,
    };
  },
  evaluateFidelity(_world, _state, measurements, step): InvariantResult[] {
    const acc = measurements.groundTruthAccuracyPct ?? 0;
    const totalHits = measurements.totalHits ?? 0;
    return [
      {
        id: "ground-truth-accuracy",
        label: "Analytical ground-truth probe accuracy",
        passed: acc === 100,
        step,
        observed: acc,
        expected: "100%",
        unit: "%",
      },
      {
        id: "finite-hits",
        label: "Finite query hit counts",
        passed: Number.isFinite(totalHits) && (step === 0 || totalHits > 0),
        step,
        observed: totalHits,
        expected: "> 0 finite hits",
      },
    ];
  },
};

export const PERFORMANCE_WORKLOADS: BenchmarkWorkloadDefinition[] = [
  separatedFreeFall,
  independentCollisionPairs,
  denseSpherePile,
  boxPyramid,
  springLattice,
  batchedSpatialQueries,
];
