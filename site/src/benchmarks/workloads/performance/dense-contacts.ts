import type { InvariantResult } from "../../../scenarios/types.js";
import type {
  BenchmarkWorkloadDefinition,
  VisualBodyDescriptor,
  WorkloadState,
} from "../../types.js";
import {
  buildStandardLadder,
  checkAllAdapterBodiesFinite,
} from "./ladder-and-checks.js";

// ============================================================================
// 3. dense-sphere-pile
// ============================================================================
export const denseSpherePile: BenchmarkWorkloadDefinition = {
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
export const boxPyramid: BenchmarkWorkloadDefinition = {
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
