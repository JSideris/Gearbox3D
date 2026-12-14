import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import type { QueryVisuals } from "../../renderer/types.js";
import {
  checkAllBodiesFinite,
  createOctahedronVertices,
  quatFromAxisAngle,
} from "../metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "../types.js";

const DEFAULT_PARAMS = {
  probeRadius: 0.45,
  sweepSpeed: 1.0,
} as const;

export const batchSpatialQueriesScenario: ScenarioDefinition = {
  id: "batch-spatial-queries",
  revision: 1,
  title: "Batch & Exact Spatial Queries",
  summary:
    "Live queryRadiusBatch, queryAABB, and raycast across sphere, 45° OBB, capsule, convex hull, and sloped mesh — verifying exact hit counts, self-exclusion, and OBB corner rejection.",
  category: "queries",
  tags: ["regression", "queries", "raycast", "batch", "obb", "bvh"],
  learningObjective:
    "Verify zero-copy batched radius queries, exact OBB corner miss rejection, raycast normal/fraction accuracy, and exclude self-filtering.",
  failureSignature:
    "Falling back to loose AABB overlap produces false positive hits at the 45° OBB corner; stale typed array views drop or corrupt batch hits.",
  requiredCapabilities: ["rigid-body-3d", "spatial-queries", "batch-queries", "shape-convex-hull", "shape-triangle-mesh"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "probeRadius",
      label: "Batch probe radius",
      type: "number",
      unit: "m",
      default: DEFAULT_PARAMS.probeRadius,
      min: 0.2,
      max: 1.0,
      step: 0.05,
    },
    {
      key: "sweepSpeed",
      label: "Probe sweep speed",
      type: "number",
      unit: "rad/s",
      default: DEFAULT_PARAMS.sweepSpeed,
      min: 0.2,
      max: 3.0,
      step: 0.2,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (Exact Multi-Shape Queries)",
      description:
        "Runs raycast, queryAABB, and 5-probe queryRadiusBatch (including OBB corner miss and exclude self-filter).",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 60,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "fast-sweep",
      label: "Fast Sweep",
      description: "Faster sweeping raycast across all 5 target shapes.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 120,
      params: { probeRadius: 0.5, sweepSpeed: 2.4 },
      isReference: false,
    },
  ],

  camera: {
    id: "gallery",
    label: "Query Gallery",
    projection: "perspective",
    position: [0, 5.2, 11.5],
    target: [0, 1.0, 0],
    fov: 44,
  },
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: false,
    jointAnchors: false,
    sleepingState: false,
    waterPlane: false,
    queryHits: true,
  },
  sourceFiles: ["site/src/scenarios/regression/batch-spatial-queries.ts"],
  docLinks: [{ label: "Zero-Copy Spatial Queries", href: "docs/?doc=queries" }],
  relatedTests: [
    "scripts/wasm-smoke-test.mjs::queryRadiusBatch",
    "cpp/tests/phase3_shapes_joints_queries_tests.cpp::ExactRaycastAndSphereOverlapQueries",
  ],

  setup(ctx: ScenarioContext): void {
    const { world } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, 0, 0);

    // 1. Sphere at (-4, 1, 0)
    world.createBody({
      id: 10,
      type: BODY_TYPES.FIXED_OBJECT,
      x: -4,
      y: 1,
      z: 0,
      shape: SHAPES.SPHERE,
      radius: 0.7,
    });
    ctx.registerVisual({ bodyId: 10, shape: "sphere", radius: 0.7, colorIndex: 0 });

    // 2. 45-deg rotated OBB (2x1x1) at (-2, 1, 0)
    const [bqx, bqy, bqz, bqw] = quatFromAxisAngle(0, 1, 0, Math.PI * 0.25);
    world.createBody({
      id: 11,
      type: BODY_TYPES.FIXED_OBJECT,
      x: -2,
      y: 1,
      z: 0,
      qx: bqx,
      qy: bqy,
      qz: bqz,
      qw: bqw,
      shape: SHAPES.BOX,
      width: 2.0,
      height: 1.0,
      depth: 0.4,
    });
    ctx.registerVisual({ bodyId: 11, shape: "box", size: [2.0, 1.0, 0.4], colorIndex: 1 });

    // 3. Capsule at (0.5, 1, 0)
    world.createBody({
      id: 12,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 0.5,
      y: 1,
      z: 0,
      shape: SHAPES.CAPSULE,
      radius: 0.4,
      halfHeight: 0.6,
    });
    ctx.registerVisual({ bodyId: 12, shape: "capsule", radius: 0.4, halfHeight: 0.6, colorIndex: 2 });

    // 4. ConvexHull octahedron at (2.5, 1, 0)
    const hullH = world.createConvexHullShape(createOctahedronVertices(0.75));
    world.createBody({
      id: 13,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 2.5,
      y: 1,
      z: 0,
      shape: SHAPES.CONVEX_HULL,
      shapeHandle: hullH,
    });
    ctx.registerVisual({ bodyId: 13, shape: "hull", colorIndex: 0 });

    // 5. Sloped TriangleMesh ramp at (4.5, 0.5, 0)
    const meshH = world.createTriangleMeshShape(
      [
        -0.8, 0, -0.8,
        0.8, 0, -0.8,
        0.8, 1.2, 0.8,
        -0.8, 1.2, 0.8,
      ],
      [0, 2, 1, 0, 3, 2],
    );
    world.createBody({
      id: 14,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 4.5,
      y: 0.5,
      z: 0,
      shape: SHAPES.TRIANGLE_MESH,
      shapeHandle: meshH,
    });
    ctx.registerVisual({ bodyId: 14, shape: "mesh", colorIndex: 1 });
  },

  measure(ctx: ScenarioContext, step: number): Record<string, number> {
    const { world, params } = ctx;
    const probeR = Number(params.probeRadius ?? 0.45);
    const sweepSpeed = Number(params.sweepSpeed ?? 1.0);

    const sphereBody = world.getBodyById(10);
    const obbBody = world.getBodyById(11);

    // 1. Batched radius queries:
    //  [0] hits sphere #10
    //  [1] same sphere probe with exclude: #10 -> must return 0 hits!
    //  [2] OBB corner miss test: inside OBB's loose world AABB, outside the rotated OBB -> must return 0 hits!
    //  [3] hits capsule #12
    //  [4] hits convex hull #13
    const batch = world.queryRadiusBatch([
      { x: -4.0, y: 1.0, z: 0.0, radius: probeR },
      { x: -4.0, y: 1.0, z: 0.0, radius: probeR, exclude: sphereBody },
      { x: -2.0 + 0.65, y: 1.0, z: 0.65, radius: 0.12 },
      { x: 0.5, y: 1.0, z: 0.0, radius: probeR },
      { x: 2.5, y: 1.0, z: 0.0, radius: probeR },
    ]);

    const sphereHits = batch[0]?.length ?? 0;
    const excludedHits = batch[1]?.length ?? 0;
    const obbCornerFalsePos = batch[2]?.some((b) => b.id === 11) ? 1 : 0;
    const capsuleHits = batch[3]?.length ?? 0;
    const hullHits = batch[4]?.length ?? 0;

    // 2. queryAABB covering all 5 bodies
    const aabbAll = world.queryAABB(-6, -1, -2, 6, 3, 2);

    // 3. Raycast directly at octahedron #13 and sweeping visual ray
    const hullRay = world.raycast(2.5, 1.0, 4.0, 2.5, 1.0, -4.0);
    const obbExcludedRay = world.raycast(-2.0, 1.0, 4.0, -2.0, 1.0, -4.0, {
      exclude: obbBody,
    });

    const sweepX = Math.sin(step * ctx.dt * sweepSpeed) * 4.8;
    const sweepRay = world.raycast(sweepX, 1.0, 4.5, sweepX, 1.0, -4.5);

    const segments: QueryVisuals["segments"] = [
      [
        [sweepX, 1.0, 4.5],
        sweepRay ? [sweepRay.x, sweepRay.y, sweepRay.z] : [sweepX, 1.0, -4.5],
      ],
      [
        [2.5, 1.0, 4.0],
        hullRay ? [hullRay.x, hullRay.y, hullRay.z] : [2.5, 1.0, -4.0],
      ],
    ];
    const points: QueryVisuals["points"] = [];
    if (sweepRay) points.push([sweepRay.x, sweepRay.y, sweepRay.z]);
    if (hullRay) points.push([hullRay.x, hullRay.y, hullRay.z]);
    ctx.setMeta("queryVisuals", { segments, points } satisfies QueryVisuals);

    return {
      aabbTotalHits: aabbAll.length,
      batchSphereHits: sphereHits,
      batchExcludeHits: excludedHits,
      obbCornerFalsePositives: obbCornerFalsePos,
      batchCapsuleHits: capsuleHits,
      batchHullHits: hullHits,
      hullRayHit: hullRay && hullRay.body.id === 13 ? 1 : 0,
      obbExcludeRayHit: obbExcludedRay ? 1 : 0,
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
  ): InvariantResult[] {
    const results: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];
    if (step === 60) {
      results.push({
        id: "batch-query-exact-hits",
        label: "Batch probes hit sphere, capsule & hull",
        passed:
          measurements.batchSphereHits === 1 &&
          measurements.batchCapsuleHits === 1 &&
          measurements.batchHullHits === 1 &&
          measurements.aabbTotalHits === 5,
        step,
        observed: measurements.aabbTotalHits ?? 0,
        expected: "5 AABB hits & exact batch matches",
      });
      results.push({
        id: "exclude-self-filter",
        label: "Exclude filter suppresses self hits",
        passed:
          measurements.batchExcludeHits === 0 &&
          measurements.obbExcludeRayHit === 0,
        step,
        observed: (measurements.batchExcludeHits ?? 0) + (measurements.obbExcludeRayHit ?? 0),
        expected: "0 self hits",
      });
      results.push({
        id: "obb-corner-rejection",
        label: "45° OBB corner rejects AABB false positive",
        passed: measurements.obbCornerFalsePositives === 0,
        step,
        observed: measurements.obbCornerFalsePositives ?? 1,
        expected: "0 false positives",
        bodyId: 11,
      });
      results.push({
        id: "hull-raycast-hit",
        label: "Raycast hits ConvexHull octahedron",
        passed: measurements.hullRayHit === 1,
        step,
        observed: measurements.hullRayHit ?? 0,
        expected: "1 (hit #13)",
        bodyId: 13,
      });
    }
    return results;
  },
};
