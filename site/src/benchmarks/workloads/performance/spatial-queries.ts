import type { EngineId } from "../../../adapters/types.js";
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

export const batchedSpatialQueries: BenchmarkWorkloadDefinition = {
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
    "Timed strictly around executing 1,000 spatial queries (500 raycast + 250 AABB + 250 radius) after 1 BVH-build step. Gearbox3D uses native queryRadiusBatch + zero-copy queryAABB/raycast; Rapier 3D, Jolt WASM, and Cannon-es run per-query JS loops over their query APIs.",
  describeTimingBoundary(engineId: EngineId): string {
    if (engineId === "gearbox3d") {
      return "Timed strictly around 1,000 spatial queries after 1 BVH-build step: Gearbox3D native queryRadiusBatch (250 radius) + zero-copy queryAABB (250) + raycast (500).";
    }
    if (engineId === "rapier3d") {
      return "Timed strictly around 1,000 spatial queries after 1 BVH-build step: per-query JS loop over Rapier 3D native query APIs (500 castRayAndGetNormal + 250 collidersWithAabbIntersectingAabb + 250 intersectionsWithShape).";
    }
    if (engineId === "cannon-es") {
      return "Timed strictly around 1,000 spatial queries after 1 broadphase-build step: per-query pure-JS loop over Cannon-es world.raycastClosest (500) + body AABB overlap scan (250) + primitive sphere overlap scan (250).";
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
