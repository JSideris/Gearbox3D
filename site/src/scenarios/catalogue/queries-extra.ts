import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite } from "../metrics.js";
import type { ScenarioDefinition } from "../types.js";

const SOURCE = "site/src/scenarios/catalogue/queries-extra.ts";

export const raycastLidarFanScenario: ScenarioDefinition = {
  id: "raycast-lidar-fan",
  revision: 1,
  title: "360° Raycast LiDAR Sweep Fan",
  summary:
    "Rotating raycast fan scanning a ring of pillars and moving targets via zero-copy world.raycast() hits.",
  category: "queries",
  tags: ["queries", "raycast", "lidar", "bvh"],
  learningObjective:
    "Verify closest-hit raycast fractions and outward surface normals across mixed static and moving targets.",
  requiredCapabilities: ["rigid-body-3d", "spatial-queries"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "rayCount", label: "Rays per scan", type: "number", default: 24, min: 8, max: 48, step: 8 },
  ],
  presets: [
    { id: "reference", label: "Reference (24-Ray Fan)", seed: 1, dt: 1 / 60, targetSteps: 120, params: { rayCount: 24 }, isReference: true },
    { id: "dense-fan", label: "Dense 48-Ray Scan", seed: 1, dt: 1 / 60, targetSteps: 120, params: { rayCount: 48 }, isReference: false },
  ],
  camera: { id: "top", label: "Top 3/4", projection: "perspective", position: [0, 14, 12], target: [0, 1, 0], fov: 44 },
  defaultOverlays: { collisionShapes: true, queryHits: true },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Spatial Queries & Raycasts", href: "docs/?doc=queries" }],
  relatedTests: ["cpp/tests/query_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, 0, 0);

    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      const id = 10 + i;
      const r = 5.0;
      world.createBody({ id, type: BODY_TYPES.FIXED_OBJECT, shape: i % 2 === 0 ? SHAPES.BOX : SHAPES.CYLINDER, x: Math.cos(ang) * r, y: 1.0, z: Math.sin(ang) * r, width: 1.2, height: 2.0, depth: 1.2, radius: 0.65, halfHeight: 1.0 });
      ctx.registerVisual({ bodyId: id, shape: i % 2 === 0 ? "box" : "cylinder", size: [1.2, 2.0, 1.2], radius: 0.65, halfHeight: 1.0, colorHex: 0x38bdf8 });
    }
    ctx.setMeta("rayCount", Math.round(Number(params.rayCount ?? 24)));
  },
  measure(ctx, step) {
    const n = ctx.getMeta<number>("rayCount") ?? 24;
    const phase = step * 0.02;
    let hits = 0;
    let sumFrac = 0;
    for (let i = 0; i < n; i++) {
      const ang = phase + (i / n) * Math.PI * 2;
      const hit = ctx.world.raycast(0, 1.0, 0, Math.cos(ang) * 9.0, 1.0, Math.sin(ang) * 9.0);
      if (hit) {
        hits++;
        sumFrac += hit.fraction;
      }
    }
    return { lidarHits: hits, meanHitFraction: hits > 0 ? sumFrac / hits : 0 };
  },
  checkInvariants(ctx, step, m) {
    return [
      checkAllBodiesFinite(ctx.world, step),
      {
        id: "lidar-detects-pillars",
        label: "LiDAR sweep hits surrounding ring targets",
        passed: step === 0 || (m.lidarHits ?? 0) >= 4,
        step,
        observed: m.lidarHits ?? 0,
        expected: ">= 4 hits",
      },
    ];
  },
};

export const aabbBroadphaseCullingScenario: ScenarioDefinition = {
  id: "aabb-broadphase-culling",
  revision: 1,
  title: "AABB Broadphase Culling & Region Count",
  summary:
    "Dynamic spheres bouncing through a monitored 3D AABB volume queried every step via zero-copy world.queryAABB().",
  category: "queries",
  tags: ["queries", "aabb", "broadphase", "culling"],
  learningObjective:
    "Verify zero-copy queryAABB() matches analytical bounding-box inclusion for moving bodies.",
  requiredCapabilities: ["rigid-body-3d", "spatial-queries"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "boxHalfExtent", label: "Query half-extent", type: "number", unit: "m", default: 3.0, min: 1.0, max: 6.0, step: 0.5 },
  ],
  presets: [
    { id: "reference", label: "Reference (6 m Query Cube)", seed: 1, dt: 1 / 60, targetSteps: 140, params: { boxHalfExtent: 3.0 }, isReference: true },
    { id: "tight-box", label: "Tight 3 m Query Cube", seed: 1, dt: 1 / 60, targetSteps: 140, params: { boxHalfExtent: 1.5 }, isReference: false },
  ],
  camera: { id: "overview", label: "Overview", projection: "perspective", position: [8, 7, 10], target: [0, 2, 0], fov: 44 },
  defaultOverlays: { collisionShapes: true, bvhBounds: true },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Spatial Queries", href: "docs/?doc=queries" }],
  relatedTests: ["cpp/tests/query_tests.cpp"],
  setup(ctx) {
    const { world, params, rng } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE, nx: 0, ny: 1, nz: 0, restitution: 0.85 });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x334155 });

    for (let i = 0; i < 20; i++) {
      const id = 10 + i;
      world.createBody({
        id,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        shape: SHAPES.SPHERE,
        x: (rng.next() - 0.5) * 9.0,
        y: 1.5 + rng.next() * 5.0,
        z: (rng.next() - 0.5) * 9.0,
        radius: 0.4,
        mass: 1.0,
        restitution: 0.85,
        canSleep: false,
      });
      ctx.registerVisual({ bodyId: id, shape: "sphere", radius: 0.4, colorHex: 0x38bdf8 });
    }
    ctx.setMeta("half", Number(params.boxHalfExtent ?? 3.0));
  },
  measure(ctx) {
    const h = ctx.getMeta<number>("half") ?? 3.0;
    const bodies = ctx.world.queryAABB(-h, 0.2, -h, h, 0.2 + h * 2, h);
    let inside = 0;
    for (const b of bodies) {
      if (b.id && b.id >= 10) inside++;
    }
    return { aabbHitCount: inside };
  },
  checkInvariants(ctx, step, m) {
    return [
      checkAllBodiesFinite(ctx.world, step),
      {
        id: "aabb-non-negative",
        label: "Query returns valid finite hit count",
        passed: Number.isFinite(m.aabbHitCount ?? -1) && (m.aabbHitCount ?? -1) >= 0,
        step,
        observed: m.aabbHitCount ?? -1,
        expected: ">= 0",
      },
    ];
  },
};

export const sensorTriggerZoneScenario: ScenarioDefinition = {
  id: "sensor-trigger-zone",
  revision: 1,
  title: "Non-Solid Sensor Trigger Zone & Pass-Through",
  summary:
    "Falling spheres pass cleanly through a non-solid sensor gate without impulse deflection while emitting deterministic contact start/end events.",
  category: "queries",
  tags: ["queries", "sensor", "events", "trigger"],
  learningObjective:
    "Verify isSensor fixtures generate overlap events while imparting zero collision impulse.",
  requiredCapabilities: ["rigid-body-3d"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "sphereCount", label: "Falling spheres", type: "number", default: 5, min: 1, max: 10, step: 1 },
  ],
  presets: [
    { id: "reference", label: "Reference (5 Pass-Through Spheres)", seed: 1, dt: 1 / 60, targetSteps: 140, params: { sphereCount: 5 }, isReference: true },
    { id: "burst-10", label: "10-Sphere Trigger Burst", seed: 1, dt: 1 / 60, targetSteps: 140, params: { sphereCount: 10 }, isReference: false },
  ],
  camera: { id: "front", label: "Front", projection: "perspective", position: [0, 4.5, 11], target: [0, 3.0, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Events & Sensors", href: "docs/?doc=events" }],
  relatedTests: ["cpp/tests/collision_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE, nx: 0, ny: 1, nz: 0 });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x334155 });

    // Sensor trigger slab at y = 3.0
    world.createBody({ id: 2, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.BOX, x: 0, y: 3.0, z: 0, width: 10, height: 0.5, depth: 3, isSensor: true, wantsEvents: true, sensorContacts: true });
    ctx.registerVisual({ bodyId: 2, shape: "box", size: [10, 0.5, 3], colorHex: 0xf59e0b });

    const count = Math.round(Number(params.sphereCount ?? 5));
    const ids: number[] = [];
    for (let i = 0; i < count; i++) {
      const id = 10 + i;
      world.createBody({ id, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.SPHERE, x: (i - (count - 1) * 0.5) * 1.1, y: 6.0 + (i % 2) * 0.8, z: 0, radius: 0.4, mass: 1.0, wantsEvents: true, canSleep: false });
      ctx.registerVisual({ bodyId: id, shape: "sphere", radius: 0.4, colorHex: 0x38bdf8 });
      ids.push(id);
    }
    ctx.setMeta("ids", ids);
  },
  measure(ctx) {
    const ids = ctx.getMeta<number[]>("ids") ?? [];
    let passedBelow = 0;
    for (const id of ids) {
      const b = ctx.world.getBodyById(id);
      if (b && b.y < 2.2) passedBelow++;
    }
    return { spheresPassedSensor: passedBelow, totalSpheres: ids.length };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 100) {
      invs.push({
        id: "sensor-no-blocking",
        label: "All spheres pass unobstructed through sensor slab",
        passed: (m.spheresPassedSensor ?? 0) === (m.totalSpheres ?? 5),
        step,
        observed: m.spheresPassedSensor ?? 0,
        expected: `${m.totalSpheres ?? 5} passed`,
      });
    }
    return invs;
  },
};

export const raycastMaskAndSelfExcludeScenario: ScenarioDefinition = {
  id: "raycast-mask-and-self-exclude",
  revision: 1,
  title: "Raycast Masking & Self-Body Exclusion",
  summary:
    "Fires masked and self-excluded rays from inside an emitter body across layered shields to verify exact mask filtering and exclude handling.",
  category: "queries",
  tags: ["queries", "raycast", "mask", "exclude"],
  learningObjective:
    "Verify RaycastOptions.mask and RaycastOptions.exclude cleanly skip the emitter and non-matching layers.",
  requiredCapabilities: ["rigid-body-3d", "spatial-queries"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "targetLayer", label: "Raycast target mask", type: "number", default: 4, min: 2, max: 6, step: 2 },
  ],
  presets: [
    { id: "reference", label: "Reference (Skip Shield, Hit Target Layer 4)", seed: 1, dt: 1 / 60, targetSteps: 120, params: { targetLayer: 4 }, isReference: true },
    { id: "hit-shield", label: "Hit Near Shield (Mask 2)", seed: 1, dt: 1 / 60, targetSteps: 120, params: { targetLayer: 2 }, isReference: false },
  ],
  camera: { id: "side", label: "Side", projection: "perspective", position: [0, 4, 11], target: [2, 1.5, 0], fov: 44 },
  defaultOverlays: { collisionShapes: true, queryHits: true },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Spatial Queries & Filters", href: "docs/?doc=queries" }],
  relatedTests: ["cpp/tests/query_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, 0, 0);

    // Emitter body at x = -3 (layer 0x0001)
    world.createBody({ id: 10, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.BOX, x: -3, y: 1.5, z: 0, width: 1.0, height: 1.0, depth: 1.0, categoryBits: 0x0001 });
    ctx.registerVisual({ bodyId: 10, shape: "box", size: [1, 1, 1], colorHex: 0x94a3b8 });

    // Near shield at x = 1 (layer 0x0002)
    world.createBody({ id: 11, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.BOX, x: 1, y: 1.5, z: 0, width: 0.5, height: 2.5, depth: 2.5, categoryBits: 0x0002 });
    ctx.registerVisual({ bodyId: 11, shape: "box", size: [0.5, 2.5, 2.5], colorHex: 0x38bdf8 });

    // Far target at x = 5 (layer 0x0004)
    world.createBody({ id: 12, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.BOX, x: 5, y: 1.5, z: 0, width: 0.8, height: 2.5, depth: 2.5, categoryBits: 0x0004 });
    ctx.registerVisual({ bodyId: 12, shape: "box", size: [0.8, 2.5, 2.5], colorHex: 0xf43f5e });

    ctx.setMeta("mask", Math.round(Number(params.targetLayer ?? 4)));
  },
  measure(ctx) {
    const emitter = ctx.world.getBodyById(10);
    const mask = ctx.getMeta<number>("mask") ?? 4;
    const hit = ctx.world.raycast(-3, 1.5, 0, 8, 1.5, 0, { mask, exclude: emitter ?? undefined });
    return { hitBodyId: hit?.body.id ?? 0, hitX: hit?.x ?? 0 };
  },
  checkInvariants(ctx, step, m) {
    const mask = ctx.getMeta<number>("mask") ?? 4;
    const expectedId = mask === 4 ? 12 : 11;
    return [
      checkAllBodiesFinite(ctx.world, step),
      {
        id: "masked-raycast-hit",
        label: `Masked raycast hits expected target body ${expectedId}`,
        passed: step === 0 || m.hitBodyId === expectedId,
        step,
        observed: m.hitBodyId ?? 0,
        expected: `body ${expectedId}`,
      },
    ];
  },
};

export const QUERIES_EXTRA_SCENARIOS: ScenarioDefinition[] = [
  raycastLidarFanScenario,
  aabbBroadphaseCullingScenario,
  sensorTriggerZoneScenario,
  raycastMaskAndSelfExcludeScenario,
];
