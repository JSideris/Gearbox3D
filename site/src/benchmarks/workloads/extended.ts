import type { AdapterWorld } from "../../adapters/types.js";
import { quatFromAxisAngle } from "../../scenarios/metrics.js";
import type { InvariantResult } from "../../scenarios/types.js";
import type {
  BenchmarkWorkloadDefinition,
  VisualBodyDescriptor,
  WorkloadState,
} from "../types.js";
import {
  buildStandardLadder,
  checkAllAdapterBodiesFinite,
} from "./performance/ladder-and-checks.js";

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

const OCTAHEDRON_VERTS: number[] = [
  0.45, 0, 0,
  -0.45, 0, 0,
  0, 0.52, 0,
  0, -0.52, 0,
  0, 0, 0.45,
  0, 0, -0.45,
];

function buildHeightfieldMeshVisual(
  rows: number,
  cols: number,
  cellSizeX: number,
  cellSizeZ: number,
  heights: number[],
): { vertices: number[]; indices: number[] } {
  const vertices: number[] = [];
  for (let r = 0; r < rows; r++) {
    const z = (r - (rows - 1) * 0.5) * cellSizeZ;
    for (let c = 0; c < cols; c++) {
      const x = (c - (cols - 1) * 0.5) * cellSizeX;
      vertices.push(x, heights[r * cols + c] ?? 0, z);
    }
  }
  const indices: number[] = [];
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const i00 = r * cols + c;
      const i10 = i00 + 1;
      const i01 = (r + 1) * cols + c;
      const i11 = i01 + 1;
      indices.push(i00, i01, i11, i00, i11, i10);
    }
  }
  return { vertices, indices };
}

// ============================================================================
// 13. mixed-convex-pile (Extended Performance 1)
// ============================================================================
const mixedConvexPile: BenchmarkWorkloadDefinition = {
  id: "mixed-convex-pile",
  revision: 1,
  title: "Mixed Convex Pile (120 Primitives + Hulls)",
  category: "performance",
  summary:
    "120 mixed spheres, boxes, capsules, cylinders, and octahedron convex hulls settling inside a static bin.",
  measureLabel: "Step time & containment",
  requiredCapabilities: ["rigid-body-3d", "shape-convex-hull"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 20,
  steadySteps: 120,
  visualSteps: 180,
  camera: {
    id: "overview",
    label: "Overview",
    projection: "perspective",
    position: [13, 10, 15],
    target: [0, 3, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() across 120 mixed dynamic shapes (including convex hulls) inside a static 5-wall bin.",
  tolerances: [
    { id: "finite-state", label: "All bodies finite", expected: "0 non-finite" },
    { id: "escaped-bodies", label: "Bin containment", expected: "<= 8 escaped" },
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

    // Bin floor + 4 walls
    const binWalls: Array<{ id: number; pos: [number, number, number]; size: [number, number, number] }> = [
      { id: 1, pos: [0, -0.5, 0], size: [12, 1, 12] },
      { id: 2, pos: [-6, 3.5, 0], size: [1, 8, 12] },
      { id: 3, pos: [6, 3.5, 0], size: [1, 8, 12] },
      { id: 4, pos: [0, 3.5, -6], size: [12, 8, 1] },
      { id: 5, pos: [0, 3.5, 6], size: [12, 8, 1] },
    ];
    for (const w of binWalls) {
      world.createBody({
        id: w.id,
        type: "fixed",
        shape: "box",
        position: w.pos,
        size: w.size,
        friction: 0.5,
        restitution: 0.1,
      });
      bodyIds.push(w.id);
      visuals.push({ id: w.id, type: "fixed", shape: "box", size: w.size, colorHex: 0x334155 });
    }

    const cols = 5;
    const rows = 4;
    for (let i = 0; i < 120; i++) {
      const id = 100 + i;
      const layer = Math.floor(i / (cols * rows));
      const rem = i % (cols * rows);
      const r = Math.floor(rem / cols);
      const c = rem % cols;
      const x = (c - (cols - 1) * 0.5) * 1.7 + (ctx.rng.next() - 0.5) * 0.25;
      const z = (r - (rows - 1) * 0.5) * 1.7 + (ctx.rng.next() - 0.5) * 0.25;
      const y = 1.0 + layer * 1.35;
      const kind = i % 5;

      if (kind === 0) {
        world.createBody({
          id,
          type: "dynamic",
          shape: "sphere",
          position: [x, y, z],
          radius: 0.42,
          mass: 1.0,
          friction: 0.5,
          restitution: 0.1,
          canSleep: false,
          linearDamping: damping,
          angularDamping: damping,
        });
        visuals.push({ id, type: "dynamic", shape: "sphere", radius: 0.42, colorHex: 0x38bdf8 });
      } else if (kind === 1) {
        world.createBody({
          id,
          type: "dynamic",
          shape: "box",
          position: [x, y, z],
          size: [0.8, 0.7, 0.8],
          mass: 1.2,
          friction: 0.5,
          restitution: 0.1,
          canSleep: false,
          linearDamping: damping,
          angularDamping: damping,
        });
        visuals.push({ id, type: "dynamic", shape: "box", size: [0.8, 0.7, 0.8], colorHex: 0x818cf8 });
      } else if (kind === 2) {
        world.createBody({
          id,
          type: "dynamic",
          shape: "capsule",
          position: [x, y, z],
          radius: 0.3,
          halfHeight: 0.35,
          mass: 1.1,
          friction: 0.5,
          restitution: 0.1,
          canSleep: false,
          linearDamping: damping,
          angularDamping: damping,
        });
        visuals.push({ id, type: "dynamic", shape: "capsule", radius: 0.3, halfHeight: 0.35, colorHex: 0x34d399 });
      } else if (kind === 3) {
        world.createBody({
          id,
          type: "dynamic",
          shape: "cylinder",
          position: [x, y, z],
          radius: 0.36,
          halfHeight: 0.35,
          mass: 1.15,
          friction: 0.5,
          restitution: 0.1,
          canSleep: false,
          linearDamping: damping,
          angularDamping: damping,
        });
        visuals.push({ id, type: "dynamic", shape: "cylinder", radius: 0.36, halfHeight: 0.35, colorHex: 0xf59e0b });
      } else {
        world.createBody({
          id,
          type: "dynamic",
          shape: "convex-hull",
          position: [x, y, z],
          vertices: OCTAHEDRON_VERTS,
          mass: 1.0,
          friction: 0.5,
          restitution: 0.1,
          canSleep: false,
          linearDamping: damping,
          angularDamping: damping,
        });
        visuals.push({ id, type: "dynamic", shape: "sphere", radius: 0.45, colorHex: 0xf472b6 });
      }
      bodyIds.push(id);
      dynamicBodyIds.push(id);
    }

    return { bodyIds, dynamicBodyIds, visuals, meta: {} };
  },
  validateInitialState(world, state): InvariantResult[] {
    return [
      {
        id: "initial-count",
        label: "120 dynamic + 5 bin walls",
        passed: world.getBodyCount() === 125,
        step: 0,
        observed: world.getBodyCount(),
        expected: "125 bodies",
      },
      checkAllAdapterBodiesFinite(world, state.bodyIds, 0),
    ];
  },
  measure(world, state): Record<string, number> {
    let escaped = 0;
    let minY = Infinity;
    for (const id of state.dynamicBodyIds) {
      const p = world.getBodyPose(id);
      if (!p) continue;
      if (p.y < minY) minY = p.y;
      if (p.y < -1.5 || Math.abs(p.x) > 7.5 || Math.abs(p.z) > 7.5) {
        escaped++;
      }
    }
    return {
      escapedBodies: escaped,
      minY: Number.isFinite(minY) ? minY : 0,
      dynamicCount: state.dynamicBodyIds.length,
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "escaped-bodies",
        label: "Bin containment",
        passed: (measurements.escapedBodies ?? 999) <= 8,
        step,
        observed: measurements.escapedBodies ?? 999,
        expected: "<= 8 escaped",
      },
    ];
  },
};

// ============================================================================
// 14. terrain-heightfield-cascade (Extended Performance 2)
// ============================================================================
const terrainHeightfieldCascade: BenchmarkWorkloadDefinition = {
  id: "terrain-heightfield-cascade",
  revision: 1,
  title: "Heightfield Terrain Cascade (80 Bodies)",
  category: "performance",
  summary:
    "80 dynamic spheres and boxes cascading into an 11×11 concave parabolic Heightfield basin.",
  measureLabel: "Step time & terrain support",
  requiredCapabilities: ["rigid-body-3d", "shape-heightfield"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 20,
  steadySteps: 120,
  visualSteps: 180,
  camera: {
    id: "overview",
    label: "Overview",
    projection: "perspective",
    position: [18, 14, 18],
    target: [0, 2.5, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() for 80 dynamic primitives colliding against an 11×11 Heightfield dish.",
  tolerances: [
    { id: "finite-state", label: "All bodies finite", expected: "0 non-finite" },
    { id: "terrain-tunnel", label: "Bodies below terrain floor", expected: "<= 4 tunneled" },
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
    const rows = 11;
    const cols = 11;
    const cell = 2.0;
    const heights: number[] = [];
    for (let r = 0; r < rows; r++) {
      const z = (r - (rows - 1) * 0.5) * cell;
      for (let c = 0; c < cols; c++) {
        const x = (c - (cols - 1) * 0.5) * cell;
        const r2 = x * x + z * z;
        heights.push(0.035 * r2 + 0.25 * Math.sin(x * 0.4) * Math.cos(z * 0.4));
      }
    }

    world.createBody({
      id: 1,
      type: "fixed",
      shape: "heightfield",
      position: [0, 0, 0],
      rows,
      cols,
      cellSizeX: cell,
      cellSizeZ: cell,
      heights,
      friction: 0.5,
      restitution: 0.1,
    });

    const meshVis = buildHeightfieldMeshVisual(rows, cols, cell, cell, heights);
    const visuals: VisualBodyDescriptor[] = [
      {
        id: 1,
        type: "fixed",
        shape: "triangle-mesh",
        vertices: meshVis.vertices,
        indices: meshVis.indices,
        colorHex: 0x334155,
      },
    ];
    const bodyIds = [1];
    const dynamicBodyIds: number[] = [];
    const damping = ctx.profile === "defaults" ? undefined : 0;

    for (let i = 0; i < 80; i++) {
      const id = 10 + i;
      const gx = (i % 8) - 3.5;
      const gz = Math.floor(i / 8) % 5 - 2;
      const layer = Math.floor(i / 40);
      const x = gx * 1.45 + (ctx.rng.next() - 0.5) * 0.2;
      const z = gz * 1.65 + (ctx.rng.next() - 0.5) * 0.2;
      const y = 5.5 + layer * 2.0 + ctx.rng.next() * 0.8;
      if (i % 2 === 0) {
        world.createBody({
          id,
          type: "dynamic",
          shape: "sphere",
          position: [x, y, z],
          radius: 0.42,
          mass: 1.0,
          friction: 0.5,
          restitution: 0.15,
          canSleep: false,
          linearDamping: damping,
          angularDamping: damping,
        });
        visuals.push({ id, type: "dynamic", shape: "sphere", radius: 0.42, colorHex: 0x38bdf8 });
      } else {
        world.createBody({
          id,
          type: "dynamic",
          shape: "box",
          position: [x, y, z],
          size: [0.75, 0.75, 0.75],
          mass: 1.0,
          friction: 0.5,
          restitution: 0.1,
          canSleep: false,
          linearDamping: damping,
          angularDamping: damping,
        });
        visuals.push({ id, type: "dynamic", shape: "box", size: [0.75, 0.75, 0.75], colorHex: 0x34d399 });
      }
      bodyIds.push(id);
      dynamicBodyIds.push(id);
    }

    return { bodyIds, dynamicBodyIds, visuals, meta: {} };
  },
  validateInitialState(world, state): InvariantResult[] {
    return [
      {
        id: "initial-count",
        label: "80 dynamic + 1 heightfield",
        passed: world.getBodyCount() === 81,
        step: 0,
        observed: world.getBodyCount(),
        expected: "81 bodies",
      },
      checkAllAdapterBodiesFinite(world, state.bodyIds, 0),
    ];
  },
  measure(world, state): Record<string, number> {
    let tunneled = 0;
    let minY = Infinity;
    for (const id of state.dynamicBodyIds) {
      const p = world.getBodyPose(id);
      if (!p) continue;
      if (p.y < minY) minY = p.y;
      if (p.y < -2.0) tunneled++;
    }
    return {
      tunneledBodies: tunneled,
      minY: Number.isFinite(minY) ? minY : 0,
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "terrain-tunnel",
        label: "Bodies below terrain floor",
        passed: (measurements.tunneledBodies ?? 999) <= 4,
        step,
        observed: measurements.tunneledBodies ?? 999,
        expected: "<= 4 tunneled",
      },
    ];
  },
};

// ============================================================================
// 15. independent-vs-large-island (Extended Performance 3)
// ============================================================================
const independentVsLargeIsland: BenchmarkWorkloadDefinition = {
  id: "independent-vs-large-island",
  revision: 1,
  title: "Independent Contact Islands (40 × 4-Box Stacks)",
  category: "performance",
  summary:
    "40 spatially separated 4-box stacks (160 dynamic boxes) measuring island-splitting throughput and parallel constraint decoupling.",
  measureLabel: "Step time & stack integrity",
  requiredCapabilities: ["rigid-body-3d"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 20,
  steadySteps: 120,
  visualSteps: 180,
  camera: {
    id: "overview",
    label: "Overview",
    projection: "perspective",
    position: [22, 16, 26],
    target: [0, 2, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() across 40 independent 4-box stacks (160 dynamic boxes).",
  tolerances: [
    { id: "finite-state", label: "All bodies finite", expected: "0 non-finite" },
    { id: "upright-tops", label: "Top boxes still standing (y > 2.8m)", expected: ">= 36 / 40" },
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
    const bodyIds = [1];
    const dynamicBodyIds: number[] = [];
    const topIds: number[] = [];
    const visuals: VisualBodyDescriptor[] = [
      { id: 1, type: "fixed", shape: "plane", normal: [0, 1, 0], colorHex: 0x334155 },
    ];

    let nextId = 10;
    for (let s = 0; s < 40; s++) {
      const gx = (s % 8) - 3.5;
      const gz = Math.floor(s / 8) - 2.0;
      const x = gx * 3.5;
      const z = gz * 3.5;
      for (let k = 0; k < 4; k++) {
        const id = nextId++;
        world.createBody({
          id,
          type: "dynamic",
          shape: "box",
          position: [x, 0.5 + k * 1.0, z],
          size: [1, 1, 1],
          mass: 1.0,
          friction: 0.7,
          restitution: 0,
          canSleep: false,
          linearDamping: damping,
          angularDamping: damping,
        });
        bodyIds.push(id);
        dynamicBodyIds.push(id);
        if (k === 3) topIds.push(id);
        visuals.push({
          id,
          type: "dynamic",
          shape: "box",
          size: [1, 1, 1],
          colorHex: k === 3 ? 0xf59e0b : 0x38bdf8,
        });
      }
    }

    return { bodyIds, dynamicBodyIds, visuals, meta: { topIds } };
  },
  validateInitialState(world, state): InvariantResult[] {
    return [
      {
        id: "initial-count",
        label: "160 dynamic + floor",
        passed: world.getBodyCount() === 161,
        step: 0,
        observed: world.getBodyCount(),
        expected: "161 bodies",
      },
      checkAllAdapterBodiesFinite(world, state.bodyIds, 0),
    ];
  },
  measure(world, state): Record<string, number> {
    const topIds = state.meta.topIds as number[];
    let upright = 0;
    let sumTopY = 0;
    for (const id of topIds) {
      const p = world.getBodyPose(id);
      if (p) {
        sumTopY += p.y;
        if (p.y > 2.8) upright++;
      }
    }
    return {
      uprightTops: upright,
      meanTopY: topIds.length > 0 ? sumTopY / topIds.length : 0,
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "upright-tops",
        label: "Top boxes still standing (y > 2.8m)",
        passed: (measurements.uprightTops ?? 0) >= 36,
        step,
        observed: measurements.uprightTops ?? 0,
        expected: ">= 36 / 40",
      },
    ];
  },
};

// ============================================================================
// 16. sleeping-city-wake-cascade (Extended Performance 4)
// ============================================================================
const sleepingCityWakeCascade: BenchmarkWorkloadDefinition = {
  id: "sleeping-city-wake-cascade",
  revision: 1,
  title: "Sleeping City & Wake Cascade (120 Blocks)",
  category: "performance",
  summary:
    "120 stacked blocks allowed to sleep followed by a high-speed wrecking sphere triggering a wake cascade.",
  measureLabel: "Step time & wake propagation",
  requiredCapabilities: ["rigid-body-3d"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 30,
  steadySteps: 120,
  visualSteps: 180,
  camera: {
    id: "overview",
    label: "Overview",
    projection: "perspective",
    position: [15, 10, 18],
    target: [0, 2.5, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() with sleeping enabled on 120 stacked blocks plus 1 dynamic impactor sphere.",
  tolerances: [
    { id: "finite-state", label: "All bodies finite", expected: "0 non-finite" },
    { id: "cascade-displacement", label: "Impactor displaced blocks", expected: ">= 2 displaced" },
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
    const damping = ctx.profile === "defaults" ? undefined : 0;
    world.createBody({
      id: 1,
      type: "fixed",
      shape: "plane",
      position: [0, 0, 0],
      normal: [0, 1, 0],
      friction: 0.7,
      restitution: 0.05,
    });
    const bodyIds = [1];
    const dynamicBodyIds: number[] = [];
    const blockInitial = new Map<number, [number, number, number]>();
    const visuals: VisualBodyDescriptor[] = [
      { id: 1, type: "fixed", shape: "plane", normal: [0, 1, 0], colorHex: 0x334155 },
    ];

    let nextId = 10;
    // 5 rows x 6 cols x 4 high = 120 blocks
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 6; c++) {
        for (let h = 0; h < 4; h++) {
          const id = nextId++;
          const x = (c - 2.5) * 1.15;
          const y = 0.5 + h * 1.0;
          const z = (r - 2.0) * 1.15;
          world.createBody({
            id,
            type: "dynamic",
            shape: "box",
            position: [x, y, z],
            size: [0.98, 0.98, 0.98],
            mass: 1.0,
            friction: 0.7,
            restitution: 0.05,
            canSleep: true,
            linearDamping: damping,
            angularDamping: damping,
          });
          bodyIds.push(id);
          dynamicBodyIds.push(id);
          blockInitial.set(id, [x, y, z]);
          visuals.push({
            id,
            type: "dynamic",
            shape: "box",
            size: [0.98, 0.98, 0.98],
            colorHex: h === 3 ? 0x38bdf8 : 0x64748b,
          });
        }
      }
    }

    // Wrecking ball approaching from -X after ~1.1s so blocks sleep first
    const ballId = 500;
    world.createBody({
      id: ballId,
      type: "dynamic",
      shape: "sphere",
      position: [-14, 1.8, 0],
      linearVelocity: [12, 1.5, 0],
      radius: 1.1,
      mass: 25.0,
      friction: 0.4,
      restitution: 0.3,
      canSleep: false,
      linearDamping: damping,
      angularDamping: damping,
    });
    bodyIds.push(ballId);
    dynamicBodyIds.push(ballId);
    visuals.push({ id: ballId, type: "dynamic", shape: "sphere", radius: 1.1, colorHex: 0xf43f5e });

    return { bodyIds, dynamicBodyIds, visuals, meta: { blockInitial } };
  },
  validateInitialState(world, state): InvariantResult[] {
    return [
      {
        id: "initial-count",
        label: "121 dynamic + floor",
        passed: world.getBodyCount() === 122,
        step: 0,
        observed: world.getBodyCount(),
        expected: "122 bodies",
      },
      checkAllAdapterBodiesFinite(world, state.bodyIds, 0),
    ];
  },
  measure(world, state): Record<string, number> {
    const blockInitial = state.meta.blockInitial as Map<number, [number, number, number]>;
    let displaced = 0;
    for (const [id, initPos] of blockInitial.entries()) {
      const p = world.getBodyPose(id);
      if (!p) continue;
      if (Math.hypot(p.x - initPos[0], p.y - initPos[1], p.z - initPos[2]) > 0.25) {
        displaced++;
      }
    }
    return {
      displacedBlocks: displaced,
      sleepingBodies: world.getSleepingBodyCount(),
      activeBodies: world.getActiveBodyCount(),
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "cascade-displacement",
        label: "Impactor displaced blocks",
        passed: step < 40 || (measurements.displacedBlocks ?? 0) >= 2,
        step,
        observed: measurements.displacedBlocks ?? 0,
        expected: ">= 2 displaced",
      },
    ];
  },
};

// ============================================================================
// 17. body-churn-swap-pop (Extended Performance 5)
// ============================================================================
const bodyChurnSwapPop: BenchmarkWorkloadDefinition = {
  id: "body-churn-swap-pop",
  revision: 1,
  title: "Body Churn / Swap-and-Pop (100 Live Bodies)",
  category: "performance",
  summary:
    "100 live dynamic bodies with deterministic periodic removeBody + createBody recycling each step exercising BVH and slot integrity.",
  measureLabel: "Step + churn time & slot integrity",
  requiredCapabilities: ["rigid-body-3d"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 20,
  steadySteps: 120,
  visualSteps: 180,
  camera: {
    id: "overview",
    label: "Overview",
    projection: "perspective",
    position: [12, 9, 14],
    target: [0, 3, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around removing 2 oldest bodies, creating 2 replacement bodies, and executing AdapterWorld.step().",
  tolerances: [
    { id: "finite-state", label: "All live bodies finite", expected: "0 non-finite" },
    { id: "live-count", label: "Live body count invariant", expected: "101 bodies" },
  ],
  matchedWorkloadConfig: {
    gravity: [0, -9.81, 0],
    dt: 1 / 60,
    velocityIterations: 6,
    positionIterations: 2,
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
      friction: 0.5,
      restitution: 0.2,
    });
    const bodyIds = [1];
    const dynamicBodyIds: number[] = [];
    const visuals: VisualBodyDescriptor[] = [
      { id: 1, type: "fixed", shape: "plane", normal: [0, 1, 0], colorHex: 0x334155 },
    ];

    for (let i = 0; i < 100; i++) {
      const id = 10 + i;
      const x = ((i % 10) - 4.5) * 1.1;
      const z = (Math.floor(i / 10) - 4.5) * 1.1;
      const y = 2.0 + (i % 5) * 0.9;
      world.createBody({
        id,
        type: "dynamic",
        shape: i % 2 === 0 ? "sphere" : "box",
        position: [x, y, z],
        radius: 0.35,
        size: [0.65, 0.65, 0.65],
        mass: 1.0,
        friction: 0.5,
        restitution: 0.2,
        canSleep: false,
        linearDamping: damping,
        angularDamping: damping,
      });
      bodyIds.push(id);
      dynamicBodyIds.push(id);
      visuals.push(
        i % 2 === 0
          ? { id, type: "dynamic", shape: "sphere", radius: 0.35, colorHex: 0x38bdf8 }
          : { id, type: "dynamic", shape: "box", size: [0.65, 0.65, 0.65], colorHex: 0x818cf8 },
      );
    }

    return {
      bodyIds,
      dynamicBodyIds,
      visuals,
      meta: {
        nextId: 1000,
        churnCount: 0,
        damping,
        rng: ctx.rng,
      },
    };
  },
  validateInitialState(world, state): InvariantResult[] {
    return [
      {
        id: "live-count",
        label: "Live body count invariant",
        passed: world.getBodyCount() === 101,
        step: 0,
        observed: world.getBodyCount(),
        expected: "101 bodies",
      },
      checkAllAdapterBodiesFinite(world, state.bodyIds, 0),
    ];
  },
  runStep(world, state): void {
    const rng = state.meta.rng as { next(): number };
    const damping = state.meta.damping as number | undefined;
    for (let k = 0; k < 2; k++) {
      const oldId = state.dynamicBodyIds.shift();
      if (oldId !== undefined) {
        world.removeBody(oldId);
        const idx = state.bodyIds.indexOf(oldId);
        if (idx >= 0) state.bodyIds.splice(idx, 1);
      }
      const newId = (state.meta.nextId as number)++;
      const x = (rng.next() - 0.5) * 9.0;
      const z = (rng.next() - 0.5) * 9.0;
      const y = 5.0 + rng.next() * 2.5;
      world.createBody({
        id: newId,
        type: "dynamic",
        shape: newId % 2 === 0 ? "sphere" : "box",
        position: [x, y, z],
        radius: 0.35,
        size: [0.65, 0.65, 0.65],
        mass: 1.0,
        friction: 0.5,
        restitution: 0.2,
        canSleep: false,
        linearDamping: damping,
        angularDamping: damping,
      });
      state.dynamicBodyIds.push(newId);
      state.bodyIds.push(newId);
      state.meta.churnCount = ((state.meta.churnCount as number) ?? 0) + 1;
    }
    world.step();
  },
  measure(world, state): Record<string, number> {
    return {
      liveBodies: world.getBodyCount(),
      totalChurned: (state.meta.churnCount as number) ?? 0,
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "live-count",
        label: "Live body count invariant",
        passed: measurements.liveBodies === 101,
        step,
        observed: measurements.liveBodies ?? 0,
        expected: "101 bodies",
      },
    ];
  },
};

// ============================================================================
// 18. ragdoll-articulated-grid (Extended Performance 6)
// ============================================================================
const ragdollArticulatedGrid: BenchmarkWorkloadDefinition = {
  id: "ragdoll-articulated-grid",
  revision: 1,
  title: "Articulated Ragdoll Grid (8 × 6-Body Ragdolls)",
  category: "performance",
  summary:
    "8 articulated 6-body ragdolls (48 dynamic limbs + 40 BallSocket/Hinge constraints) dropping onto a floor.",
  measureLabel: "Step time & joint cohesion",
  requiredCapabilities: ["rigid-body-3d", "joints-ball-socket", "joints-hinge"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 20,
  steadySteps: 120,
  visualSteps: 180,
  camera: {
    id: "overview",
    label: "Overview",
    projection: "perspective",
    position: [12, 8, 14],
    target: [0, 2, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() for 8 articulated ragdolls (48 dynamic bodies, 40 joints).",
  tolerances: [
    { id: "finite-state", label: "All bodies finite", expected: "0 non-finite" },
    { id: "limb-cohesion", label: "Max torso-to-limb separation", expected: "< 3.0 m", unit: "m" },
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
    world.createBody({
      id: 1,
      type: "fixed",
      shape: "plane",
      position: [0, 0, 0],
      normal: [0, 1, 0],
      friction: 0.6,
      restitution: 0.05,
    });
    const bodyIds = [1];
    const dynamicBodyIds: number[] = [];
    const visuals: VisualBodyDescriptor[] = [
      { id: 1, type: "fixed", shape: "plane", normal: [0, 1, 0], colorHex: 0x334155 },
    ];
    const pairs: Array<[number, number]> = [];

    let nextId = 10;
    for (let r = 0; r < 8; r++) {
      const gx = (r % 4) - 1.5;
      const gz = Math.floor(r / 4) - 0.5;
      const cx = gx * 3.0;
      const cz = gz * 3.5;
      const baseY = 3.2 + (r % 2) * 0.6;

      const torso = nextId++;
      const head = nextId++;
      const armL = nextId++;
      const armR = nextId++;
      const legL = nextId++;
      const legR = nextId++;

      const addPart = (
        id: number,
        pos: [number, number, number],
        size: [number, number, number],
        mass: number,
        colorHex: number,
      ) => {
        world.createBody({
          id,
          type: "dynamic",
          shape: "box",
          position: pos,
          size,
          mass,
          friction: 0.6,
          restitution: 0.05,
          canSleep: false,
          linearDamping: damping,
          angularDamping: damping,
        });
        bodyIds.push(id);
        dynamicBodyIds.push(id);
        visuals.push({ id, type: "dynamic", shape: "box", size, colorHex });
      };

      addPart(torso, [cx, baseY, cz], [0.55, 0.85, 0.3], 4.0, 0x38bdf8);
      addPart(head, [cx, baseY + 0.72, cz], [0.34, 0.34, 0.34], 1.2, 0xf59e0b);
      addPart(armL, [cx - 0.52, baseY + 0.15, cz], [0.45, 0.18, 0.18], 1.0, 0x34d399);
      addPart(armR, [cx + 0.52, baseY + 0.15, cz], [0.45, 0.18, 0.18], 1.0, 0x34d399);
      addPart(legL, [cx - 0.18, baseY - 0.85, cz], [0.22, 0.75, 0.22], 1.6, 0x818cf8);
      addPart(legR, [cx + 0.18, baseY - 0.85, cz], [0.22, 0.75, 0.22], 1.6, 0x818cf8);

      world.createJoint({
        type: "ball-socket",
        bodyAId: torso,
        bodyBId: head,
        worldAnchor: [cx, baseY + 0.5, cz],
      });
      world.createJoint({
        type: "ball-socket",
        bodyAId: torso,
        bodyBId: armL,
        worldAnchor: [cx - 0.3, baseY + 0.15, cz],
      });
      world.createJoint({
        type: "ball-socket",
        bodyAId: torso,
        bodyBId: armR,
        worldAnchor: [cx + 0.3, baseY + 0.15, cz],
      });
      world.createJoint({
        type: "hinge",
        bodyAId: torso,
        bodyBId: legL,
        worldAnchor: [cx - 0.18, baseY - 0.45, cz],
        worldAxis: [1, 0, 0],
      });
      world.createJoint({
        type: "hinge",
        bodyAId: torso,
        bodyBId: legR,
        worldAnchor: [cx + 0.18, baseY - 0.45, cz],
        worldAxis: [1, 0, 0],
      });

      pairs.push([torso, head], [torso, armL], [torso, armR], [torso, legL], [torso, legR]);
    }

    return { bodyIds, dynamicBodyIds, visuals, meta: { pairs } };
  },
  validateInitialState(world, state): InvariantResult[] {
    return [
      {
        id: "initial-count",
        label: "48 ragdoll limbs + floor",
        passed: world.getBodyCount() === 49,
        step: 0,
        observed: world.getBodyCount(),
        expected: "49 bodies",
      },
      checkAllAdapterBodiesFinite(world, state.bodyIds, 0),
    ];
  },
  measure(world, state): Record<string, number> {
    const pairs = state.meta.pairs as Array<[number, number]>;
    let maxDist = 0;
    for (const [a, b] of pairs) {
      const pa = world.getBodyPose(a);
      const pb = world.getBodyPose(b);
      if (!pa || !pb) continue;
      const d = Math.hypot(pb.x - pa.x, pb.y - pa.y, pb.z - pa.z);
      if (d > maxDist) maxDist = d;
    }
    return { maxLimbSeparationM: maxDist };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "limb-cohesion",
        label: "Max torso-to-limb separation",
        passed: (measurements.maxLimbSeparationM ?? Infinity) < 3.0,
        step,
        observed: measurements.maxLimbSeparationM ?? Infinity,
        expected: "< 3.0 m",
        unit: "m",
      },
    ];
  },
};

// ============================================================================
// 19. pendulum-joint-stretch (Extended Fidelity 1)
// ============================================================================
const pendulumJointStretch: BenchmarkWorkloadDefinition = {
  id: "pendulum-joint-stretch",
  revision: 1,
  title: "Heavy Pendulum Joint Stretch",
  category: "fidelity",
  summary:
    "10 kg pendulum bob swinging from horizontal on a 3 m BallSocketJoint arm, measuring max anchor separation under centripetal tension.",
  measureLabel: "Max joint anchor stretch",
  requiredCapabilities: ["rigid-body-3d", "joints-ball-socket"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 0,
  steadySteps: 240,
  visualSteps: 240,
  camera: {
    id: "front",
    label: "Front",
    projection: "perspective",
    position: [0, 3.5, 10],
    target: [0, 3.2, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() over 240 steps of a 10 kg rigid pendulum.",
  tolerances: [
    { id: "finite-state", label: "All bodies finite", expected: "0 non-finite" },
    { id: "joint-stretch", label: "Max joint anchor stretch", expected: "< 0.10 m", unit: "m" },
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
    const pivotY = 5.5;
    const armLen = 3.0;
    world.createBody({
      id: 1,
      type: "fixed",
      shape: "sphere",
      position: [0, pivotY, 0],
      radius: 0.2,
    });
    world.createBody({
      id: 2,
      type: "dynamic",
      shape: "sphere",
      position: [armLen, pivotY, 0],
      radius: 0.45,
      mass: 10.0,
      canSleep: false,
      linearDamping: damping,
      angularDamping: damping,
    });
    world.createJoint({
      id: 1,
      type: "ball-socket",
      bodyAId: 1,
      bodyBId: 2,
      anchorA: [0, 0, 0],
      anchorB: [-armLen, 0, 0],
    });
    return {
      bodyIds: [1, 2],
      dynamicBodyIds: [2],
      visuals: [
        { id: 1, type: "fixed", shape: "sphere", radius: 0.2, colorHex: 0xf59e0b },
        { id: 2, type: "dynamic", shape: "sphere", radius: 0.45, colorHex: 0x38bdf8 },
      ],
      springs: [{ bodyAId: 1, bodyBId: 2, colorHex: 0x94a3b8 }],
      meta: { pivotY, armLen, maxStretch: 0 },
    };
  },
  validateInitialState(world, state): InvariantResult[] {
    const p = world.getBodyPose(2);
    return [
      {
        id: "initial-arm",
        label: "Initial horizontal arm 3.0 m",
        passed: p !== null && Math.abs(p.x - 3.0) < 1e-3,
        step: 0,
        observed: p?.x ?? NaN,
        expected: "3.0 m",
        unit: "m",
      },
      checkAllAdapterBodiesFinite(world, state.bodyIds, 0),
    ];
  },
  sampleStep(world, state): void {
    const p = world.getBodyPose(2);
    if (!p) return;
    const pivotY = state.meta.pivotY as number;
    const armLen = state.meta.armLen as number;
    const dist = Math.hypot(p.x, p.y - pivotY, p.z);
    const stretch = Math.abs(dist - armLen);
    if (stretch > (state.meta.maxStretch as number)) {
      state.meta.maxStretch = stretch;
    }
  },
  measure(world, state): Record<string, number> {
    const p = world.getBodyPose(2);
    const pivotY = state.meta.pivotY as number;
    const armLen = state.meta.armLen as number;
    const finalStretch = p ? Math.abs(Math.hypot(p.x, p.y - pivotY, p.z) - armLen) : 999;
    return {
      maxJointStretchM: state.meta.maxStretch as number,
      finalStretchM: finalStretch,
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "joint-stretch",
        label: "Max joint anchor stretch",
        passed: (measurements.maxJointStretchM ?? Infinity) < 0.1,
        step,
        observed: measurements.maxJointStretchM ?? Infinity,
        expected: "< 0.10 m",
        unit: "m",
      },
    ];
  },
};

// ============================================================================
// 20. rolling-cylinder-chatter (Extended Fidelity 2)
// ============================================================================
const rollingCylinderChatter: BenchmarkWorkloadDefinition = {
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
// 21. gear-phase-coupling (Extended Fidelity 3 — Gearbox3D & Jolt)
// ============================================================================
const gearPhaseCoupling: BenchmarkWorkloadDefinition = {
  id: "gear-phase-coupling",
  revision: 1,
  title: "Multi-Turn Gear Phase Coupling (2:1)",
  category: "fidelity",
  summary:
    "Motorized HingeJoint coupled to a driven HingeJoint via a 2:1 GearJoint, tracking multi-turn phase error (supported on Gearbox3D & Jolt).",
  measureLabel: "Gear ratio phase error (rad)",
  requiredCapabilities: ["rigid-body-3d", "joints-hinge", "joints-gear"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 0,
  steadySteps: 180,
  visualSteps: 180,
  camera: {
    id: "front",
    label: "Front",
    projection: "perspective",
    position: [0, 3, 8],
    target: [0, 2, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() over 180 steps of two coupled hinge rotors linked by a 2:1 GearJoint.",
  tolerances: [
    { id: "finite-state", label: "All bodies finite", expected: "0 non-finite" },
    { id: "driver-rotation", label: "Driver accumulated rotation", expected: "> 4.0 rad", unit: "rad" },
    { id: "gear-phase-err", label: "Gear phase error", expected: "< 0.35 rad", unit: "rad" },
  ],
  matchedWorkloadConfig: {
    gravity: [0, 0, 0],
    dt: 1 / 60,
    velocityIterations: 12,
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
    world.createBody({
      id: 1,
      type: "fixed",
      shape: "box",
      position: [0, 2, -1],
      size: [5, 0.4, 0.4],
    });
    world.createBody({
      id: 2,
      type: "dynamic",
      shape: "box",
      position: [-1.5, 2, 0],
      size: [1.4, 0.35, 0.35],
      mass: 2.0,
      canSleep: false,
      linearDamping: damping,
      angularDamping: damping,
    });
    world.createBody({
      id: 3,
      type: "dynamic",
      shape: "box",
      position: [1.5, 2, 0],
      size: [1.0, 0.35, 0.35],
      mass: 1.0,
      canSleep: false,
      linearDamping: damping,
      angularDamping: damping,
    });

    const j1 = world.createJoint({
      id: 1,
      type: "hinge",
      bodyAId: 1,
      bodyBId: 2,
      worldAnchor: [-1.5, 2, 0],
      worldAxis: [0, 0, 1],
      enableMotor: true,
      motorSpeed: 3.0,
      maxMotorTorque: 40,
    });
    const j2 = world.createJoint({
      id: 2,
      type: "hinge",
      bodyAId: 1,
      bodyBId: 3,
      worldAnchor: [1.5, 2, 0],
      worldAxis: [0, 0, 1],
    });
    world.createJoint({
      id: 3,
      type: "gear",
      joint1Id: j1,
      joint2Id: j2,
      ratio: 2.0,
    });

    return {
      bodyIds: [1, 2, 3],
      dynamicBodyIds: [2, 3],
      visuals: [
        { id: 1, type: "fixed", shape: "box", size: [5, 0.4, 0.4], colorHex: 0x334155 },
        { id: 2, type: "dynamic", shape: "box", size: [1.4, 0.35, 0.35], colorHex: 0x38bdf8 },
        { id: 3, type: "dynamic", shape: "box", size: [1.0, 0.35, 0.35], colorHex: 0xf59e0b },
      ],
      meta: {
        theta1: 0,
        theta2: 0,
        ratio: 2.0,
        dt: ctx.dt,
      },
    };
  },
  validateInitialState(world, state): InvariantResult[] {
    return [checkAllAdapterBodiesFinite(world, state.bodyIds, 0)];
  },
  sampleStep(world, state): void {
    const v1 = world.getBodyVelocity(2);
    const v2 = world.getBodyVelocity(3);
    const dt = (state.meta.dt as number) || 1 / 60;
    if (v1) state.meta.theta1 = (state.meta.theta1 as number) + v1.wz * dt;
    if (v2) state.meta.theta2 = (state.meta.theta2 as number) + v2.wz * dt;
  },
  measure(_world, state): Record<string, number> {
    const t1 = state.meta.theta1 as number;
    const t2 = state.meta.theta2 as number;
    const ratio = state.meta.ratio as number;
    // Gear sign convention may be +ratio or -ratio depending on axis orientation; evaluate best match
    const errPlus = Math.abs(t1 + ratio * t2);
    const errMinus = Math.abs(t1 - ratio * t2);
    const errInvPlus = Math.abs(t2 + ratio * t1);
    const errInvMinus = Math.abs(t2 - ratio * t1);
    const phaseError = Math.min(errPlus, errMinus, errInvPlus, errInvMinus);
    return {
      driverAngleRad: Math.abs(t1),
      drivenAngleRad: Math.abs(t2),
      gearPhaseErrorRad: phaseError,
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "driver-rotation",
        label: "Driver accumulated rotation",
        passed: step < 120 || (measurements.driverAngleRad ?? 0) > 4.0,
        step,
        observed: measurements.driverAngleRad ?? 0,
        expected: "> 4.0 rad",
        unit: "rad",
      },
      {
        id: "gear-phase-err",
        label: "Gear phase error",
        passed: (measurements.gearPhaseErrorRad ?? Infinity) < 0.35,
        step,
        observed: measurements.gearPhaseErrorRad ?? Infinity,
        expected: "< 0.35 rad",
        unit: "rad",
      },
    ];
  },
};

// ============================================================================
// 22. free-rotation-dzhanibekov (Extended Fidelity 4)
// ============================================================================
const freeRotationDzhanibekov: BenchmarkWorkloadDefinition = {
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

// ============================================================================
// 23. floating-equilibrium-buoyancy (Extended Fidelity 5 — Gearbox3D-only)
// ============================================================================
const floatingEquilibriumBuoyancy: BenchmarkWorkloadDefinition = {
  id: "floating-equilibrium-buoyancy",
  revision: 1,
  title: "Archimedes Floating Equilibrium (Gearbox3D Only)",
  category: "fidelity",
  summary:
    "Half-water-density 1 m cube (ρ=500 kg/m³) dropped into water (ρ=1000 kg/m³, y=0), verifying analytical 50% draft equilibrium.",
  measureLabel: "Hydrostatic draft error",
  requiredCapabilities: ["rigid-body-3d", "buoyancy"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 0,
  steadySteps: 300,
  visualSteps: 300,
  camera: {
    id: "side",
    label: "Side",
    projection: "perspective",
    position: [5, 2.5, 6],
    target: [0, 0, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() over 300 steps with Gearbox3D native 3D Archimedes buoyancy + hydrodynamic drag.",
  tolerances: [
    { id: "finite-state", label: "All bodies finite", expected: "0 non-finite" },
    { id: "draft-error", label: "Equilibrium draft error (y = 0.0 m)", expected: "< 0.08 m", unit: "m" },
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
  setup(world): WorkloadState {
    world.setWater({
      surfaceY: 0,
      density: 1000,
      drag: true,
    });
    world.createBody({
      id: 1,
      type: "dynamic",
      shape: "box",
      position: [0, 0.35, 0],
      size: [1.0, 1.0, 1.0],
      density: 500,
      canSleep: false,
      buoyancy: { linearDrag: 2.5, angularDrag: 1.5 },
    });
    return {
      bodyIds: [1],
      dynamicBodyIds: [1],
      visuals: [
        { id: 1, type: "dynamic", shape: "box", size: [1.0, 1.0, 1.0], colorHex: 0x38bdf8 },
      ],
      meta: {},
    };
  },
  validateInitialState(world, state): InvariantResult[] {
    return [checkAllAdapterBodiesFinite(world, state.bodyIds, 0)];
  },
  measure(world): Record<string, number> {
    const p = world.getBodyPose(1);
    const v = world.getBodyVelocity(1);
    return {
      equilibriumDraftErrorM: Math.abs(p?.y ?? 999),
      finalY: p?.y ?? 0,
      finalVy: v?.vy ?? 0,
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "draft-error",
        label: "Equilibrium draft error (y = 0.0 m)",
        passed: step < 180 || (measurements.equilibriumDraftErrorM ?? Infinity) < 0.08,
        step,
        observed: measurements.equilibriumDraftErrorM ?? Infinity,
        expected: "< 0.08 m",
        unit: "m",
      },
    ];
  },
};

// ============================================================================
// 24. aero-drag-terminal-velocity (Extended Fidelity 6 — Gearbox3D-only)
// ============================================================================
const aeroDragTerminalVelocity: BenchmarkWorkloadDefinition = {
  id: "aero-drag-terminal-velocity",
  revision: 1,
  title: "Aerodynamic Drag Terminal Velocity (Gearbox3D Only)",
  category: "fidelity",
  summary:
    "2 kg sphere (r=0.5 m, Cd=0.47) falling in uniform 1.225 kg/m³ atmosphere verifying convergence toward analytical terminal speed.",
  measureLabel: "Terminal velocity error",
  requiredCapabilities: ["rigid-body-3d", "aerodynamics"],
  dt: 1 / 60,
  defaultSeed: 1,
  warmupSteps: 0,
  steadySteps: 300,
  visualSteps: 300,
  camera: {
    id: "side",
    label: "Side",
    projection: "perspective",
    position: [12, 5, 16],
    target: [0, 0, 0],
    fov: 45,
  },
  timingBoundaryDescription:
    "Timed strictly around AdapterWorld.step() over 300 steps with Gearbox3D native 3D aerodynamic drag.",
  tolerances: [
    { id: "finite-state", label: "All bodies finite", expected: "0 non-finite" },
    { id: "terminal-vel-err", label: "Terminal velocity error vs analytical", expected: "<= 8.0%", unit: "%" },
  ],
  matchedWorkloadConfig: {
    gravity: [0, -9.81, 0],
    dt: 1 / 60,
    velocityIterations: 4,
    positionIterations: 2,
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
  setup(world): WorkloadState {
    const rho = 1.225;
    const mass = 2.0;
    const r = 0.5;
    const area = Math.PI * r * r;
    const cd = 0.47;
    const vt = Math.sqrt((2 * mass * 9.81) / (rho * cd * area));

    world.setAir({ density: rho, velocity: [0, 0, 0] });
    world.createBody({
      id: 1,
      type: "dynamic",
      shape: "sphere",
      position: [0, 80, 0],
      radius: r,
      mass,
      canSleep: false,
      aerodynamics: { cd, referenceArea: area },
    });
    return {
      bodyIds: [1],
      dynamicBodyIds: [1],
      visuals: [
        { id: 1, type: "dynamic", shape: "sphere", radius: r, colorHex: 0x34d399 },
      ],
      meta: { analyticalVt: vt },
    };
  },
  validateInitialState(world, state): InvariantResult[] {
    return [checkAllAdapterBodiesFinite(world, state.bodyIds, 0)];
  },
  measure(world, state): Record<string, number> {
    const v = world.getBodyVelocity(1);
    const speed = Math.abs(v?.vy ?? 0);
    const vt = (state.meta.analyticalVt as number) || 1;
    const errPct = (Math.abs(speed - vt) / vt) * 100;
    return {
      observedSpeedMps: speed,
      analyticalTerminalSpeedMps: vt,
      terminalVelocityErrorPct: errPct,
    };
  },
  evaluateFidelity(world, state, measurements, step): InvariantResult[] {
    return [
      checkAllAdapterBodiesFinite(world, state.bodyIds, step),
      {
        id: "terminal-vel-err",
        label: "Terminal velocity error vs analytical",
        passed: step < 240 || (measurements.terminalVelocityErrorPct ?? Infinity) <= 8.0,
        step,
        observed: measurements.terminalVelocityErrorPct ?? Infinity,
        expected: "<= 8.0%",
        unit: "%",
      },
    ];
  },
};

export const EXTENDED_BENCHMARK_WORKLOADS: readonly BenchmarkWorkloadDefinition[] = [
  mixedConvexPile,
  terrainHeightfieldCascade,
  independentVsLargeIsland,
  sleepingCityWakeCascade,
  bodyChurnSwapPop,
  ragdollArticulatedGrid,
  pendulumJointStretch,
  rollingCylinderChatter,
  gearPhaseCoupling,
  freeRotationDzhanibekov,
  floatingEquilibriumBuoyancy,
  aeroDragTerminalVelocity,
];
