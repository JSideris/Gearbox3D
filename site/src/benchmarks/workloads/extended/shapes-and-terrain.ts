import type { InvariantResult } from "../../../scenarios/types.js";
import type {
  BenchmarkWorkloadDefinition,
  VisualBodyDescriptor,
  WorkloadState,
} from "../../types.js";
import {
  buildStandardLadder,
  checkAllAdapterBodiesFinite,
} from "../performance/ladder-and-checks.js";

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
export const mixedConvexPile: BenchmarkWorkloadDefinition = {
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
export const terrainHeightfieldCascade: BenchmarkWorkloadDefinition = {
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
