import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite, quatFromAxisAngle } from "../metrics.js";
import type { ScenarioDefinition } from "../types.js";

const SOURCE = "site/src/scenarios/catalogue/collision-extra.ts";

export const capsuleOnCapsuleCrossScenario: ScenarioDefinition = {
  id: "capsule-on-capsule-cross",
  revision: 1,
  title: "Capsule-on-Capsule Skew Cross",
  summary:
    "Orthogonal 3D capsules colliding across skew line segments, exercising analytic segment-segment closest-point narrowphase.",
  category: "collision",
  tags: ["collision", "capsule", "narrowphase", "skew-segments"],
  learningObjective:
    "Verify clean contact normals and stable resting equilibrium between orthogonal 3D capsules.",
  requiredCapabilities: ["rigid-body-3d"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "dropHeight", label: "Upper capsule drop Y", type: "number", unit: "m", default: 2.8, min: 1.2, max: 6.0, step: 0.2 },
  ],
  presets: [
    { id: "reference", label: "Reference (2.8 m Drop)", seed: 1, dt: 1 / 60, targetSteps: 160, params: { dropHeight: 2.8 }, isReference: true },
    { id: "high-drop", label: "High Drop (5.0 m)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { dropHeight: 5.0 }, isReference: false },
  ],
  camera: { id: "overview", label: "3/4 View", projection: "perspective", position: [4.5, 3.6, 6.2], target: [0, 1.2, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Shapes & Collision Geometry", href: "docs/?doc=shapes" }],
  relatedTests: ["cpp/tests/collision_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE, nx: 0, ny: 1, nz: 0, sFriction: 0.7, kFriction: 0.65 });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x334155 });

    const qX = quatFromAxisAngle(0, 0, 1, Math.PI / 2);
    const qZ = quatFromAxisAngle(1, 0, 0, Math.PI / 2);
    world.createBody({
      id: 10,
      type: BODY_TYPES.FIXED_OBJECT,
      shape: SHAPES.CAPSULE,
      x: 0,
      y: 0.5,
      z: 0,
      qx: qX[0],
      qy: qX[1],
      qz: qX[2],
      qw: qX[3],
      radius: 0.45,
      halfHeight: 1.2,
      sFriction: 0.6,
      kFriction: 0.55,
    });
    ctx.registerVisual({ bodyId: 10, shape: "capsule", radius: 0.45, halfHeight: 1.2, colorHex: 0x64748b });

    world.createBody({
      id: 11,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      shape: SHAPES.CAPSULE,
      x: 0.05,
      y: Number(params.dropHeight ?? 2.8),
      z: 0,
      qx: qZ[0],
      qy: qZ[1],
      qz: qZ[2],
      qw: qZ[3],
      radius: 0.42,
      halfHeight: 1.1,
      mass: 2.0,
      sFriction: 0.6,
      kFriction: 0.55,
      restitution: 0.15,
      canSleep: false,
    });
    ctx.registerVisual({ bodyId: 11, shape: "capsule", radius: 0.42, halfHeight: 1.1, colorHex: 0x38bdf8 });
  },
  measure(ctx) {
    const b = ctx.world.getBodyById(11);
    return { upperCapsuleY: b?.y ?? 0, upperCapsuleSpeed: b ? Math.hypot(b.vx, b.vy, b.vz) : 0 };
  },
  checkInvariants(ctx, step, m) {
    return [
      checkAllBodiesFinite(ctx.world, step),
      {
        id: "capsule-above-floor",
        label: "Upper capsule remains above floor",
        passed: (m.upperCapsuleY ?? 0) > 0.25,
        step,
        observed: m.upperCapsuleY ?? 0,
        expected: "> 0.25 m",
        unit: "m",
      },
    ];
  },
};

export const convexHullPolyhedraMixScenario: ScenarioDefinition = {
  id: "convex-hull-polyhedra-mix",
  revision: 1,
  title: "Convex Hull Polyhedra Mix (ShapePool)",
  summary:
    "Octahedra, truncated pyramids, and triangular prisms allocated in ShapePool settling together via GJK/EPA convex narrowphase.",
  category: "collision",
  tags: ["collision", "convex-hull", "shape-pool", "gjk", "epa"],
  learningObjective:
    "Verify ShapePool handle sharing across multiple distinct convex hull polyhedra.",
  requiredCapabilities: ["rigid-body-3d", "shape-convex-hull"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "hullCount", label: "Convex hull count", type: "number", default: 18, min: 6, max: 30, step: 3 },
  ],
  presets: [
    { id: "reference", label: "Reference (18 Polyhedra)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { hullCount: 18 }, isReference: true },
    { id: "dense-mix", label: "Dense Mix (27 Polyhedra)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { hullCount: 27 }, isReference: false },
  ],
  camera: { id: "overview", label: "Overview", projection: "perspective", position: [7, 6.5, 9], target: [0, 1.8, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Shapes & ShapePool", href: "docs/?doc=shapes" }],
  relatedTests: ["cpp/tests/collision_tests.cpp"],
  setup(ctx) {
    const { world, params, rng } = ctx;
    const count = Math.round(Number(params.hullCount ?? 18));
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE, nx: 0, ny: 1, nz: 0, sFriction: 0.65, kFriction: 0.6 });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x334155 });

    const octa = world.createConvexHullShape([
      0.55, 0, 0, -0.55, 0, 0, 0, 0.65, 0, 0, -0.65, 0, 0, 0, 0.55, 0, 0, -0.55,
    ]);
    const pyramid = world.createConvexHullShape([
      -0.6, -0.4, -0.6, 0.6, -0.4, -0.6, 0.6, -0.4, 0.6, -0.6, -0.4, 0.6, 0, 0.65, 0,
    ]);
    const prism = world.createConvexHullShape([
      -0.5, -0.4, -0.55, 0.5, -0.4, -0.55, 0, 0.5, -0.55,
      -0.5, -0.4, 0.55, 0.5, -0.4, 0.55, 0, 0.5, 0.55,
    ]);
    const handles = [octa, pyramid, prism];
    const colors = [0x38bdf8, 0xf59e0b, 0x34d399];

    const dynIds: number[] = [];
    for (let i = 0; i < count; i++) {
      const id = 10 + i;
      const kind = i % 3;
      const x = ((i % 3) - 1) * 1.45 + (rng.next() - 0.5) * 0.25;
      const z = (Math.floor(i / 3) % 3 - 1) * 1.45 + (rng.next() - 0.5) * 0.25;
      const y = 1.2 + Math.floor(i / 9) * 1.65;
      world.createBody({
        id,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        shape: SHAPES.CONVEX_HULL,
        shapeHandle: handles[kind],
        x,
        y,
        z,
        mass: 1.5,
        sFriction: 0.6,
        kFriction: 0.55,
        restitution: 0.1,
        canSleep: false,
      });
      ctx.registerVisual({ bodyId: id, shape: "hull", colorHex: colors[kind] });
      dynIds.push(id);
    }
    ctx.setMeta("dynIds", dynIds);
  },
  measure(ctx) {
    const ids = ctx.getMeta<number[]>("dynIds") ?? [];
    let minY = Infinity;
    for (const id of ids) {
      const b = ctx.world.getBodyById(id);
      if (b && b.y < minY) minY = b.y;
    }
    return { minHullY: Number.isFinite(minY) ? minY : 0, hullCount: ids.length };
  },
  checkInvariants(ctx, step, m) {
    return [
      checkAllBodiesFinite(ctx.world, step),
      {
        id: "hulls-above-floor",
        label: "All convex hulls stay above ground plane",
        passed: (m.minHullY ?? -99) > -0.25,
        step,
        observed: m.minHullY ?? -99,
        expected: "> -0.25 m",
        unit: "m",
      },
    ];
  },
};

export const compoundLBracketInterlockScenario: ScenarioDefinition = {
  id: "compound-l-bracket-interlock",
  revision: 1,
  title: "Compound L-Bracket Interlock & Offset COM",
  summary:
    "Multi-fixture compound L-brackets with analytically computed off-center mass and inertia tensors interlocking on a table.",
  category: "collision",
  tags: ["collision", "compound", "fixtures", "inertia", "offset-com"],
  learningObjective:
    "Demonstrate multi-fixture compound body inertia and non-convex interlocking collision response.",
  requiredCapabilities: ["rigid-body-3d"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "bracketCount", label: "L-bracket pairs", type: "number", default: 4, min: 2, max: 8, step: 1 },
  ],
  presets: [
    { id: "reference", label: "Reference (4 L-Brackets)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { bracketCount: 4 }, isReference: true },
    { id: "pile-8", label: "Interlocking Pile (8 Brackets)", seed: 1, dt: 1 / 60, targetSteps: 200, params: { bracketCount: 8 }, isReference: false },
  ],
  camera: { id: "overview", label: "3/4 View", projection: "perspective", position: [6, 5.5, 8], target: [0, 1.5, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [
    { label: "Fixtures & Compound Bodies", href: "docs/?doc=fixtures" },
    { label: "Rigid-Body Inertia Research", href: "research/?article=rigid-body-inertia-and-compounds" },
  ],
  relatedTests: ["cpp/tests/phase_b_fidelity_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    const count = Math.round(Number(params.bracketCount ?? 4));
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE, nx: 0, ny: 1, nz: 0, sFriction: 0.7, kFriction: 0.65 });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x334155 });

    const ids: number[] = [];
    for (let i = 0; i < count; i++) {
      const id = 10 + i;
      const q = quatFromAxisAngle(0, 1, 0, i * 0.8);
      world.createBody({
        id,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        x: (i % 2 === 0 ? -0.45 : 0.45),
        y: 1.0 + i * 1.15,
        z: 0,
        qx: q[0],
        qy: q[1],
        qz: q[2],
        qw: q[3],
        canSleep: false,
        fixtures: [
          { shape: SHAPES.BOX, localX: 0, localY: 0, localZ: 0, width: 1.8, height: 0.35, depth: 0.4, density: 400, sFriction: 0.7, kFriction: 0.65 },
          { shape: SHAPES.BOX, localX: -0.72, localY: 0.65, localZ: 0, width: 0.35, height: 1.0, depth: 0.4, density: 400, sFriction: 0.7, kFriction: 0.65 },
        ],
      });
      ctx.registerVisual({ bodyId: id, shape: "compound", colorHex: i % 2 === 0 ? 0x38bdf8 : 0xf59e0b });
      ids.push(id);
    }
    ctx.setMeta("ids", ids);
  },
  measure(ctx) {
    const ids = ctx.getMeta<number[]>("ids") ?? [];
    let minY = Infinity;
    for (const id of ids) {
      const b = ctx.world.getBodyById(id);
      if (b && b.y < minY) minY = b.y;
    }
    return { minBracketY: Number.isFinite(minY) ? minY : 0 };
  },
  checkInvariants(ctx, step, m) {
    return [
      checkAllBodiesFinite(ctx.world, step),
      {
        id: "brackets-supported",
        label: "Compound brackets stay above floor",
        passed: (m.minBracketY ?? -99) > -0.1,
        step,
        observed: m.minBracketY ?? -99,
        expected: "> -0.1 m",
        unit: "m",
      },
    ];
  },
};

export const thinWallHighSpeedSubstepsScenario: ScenarioDefinition = {
  id: "thin-wall-high-speed-substeps",
  revision: 1,
  title: "Thin Wall Impact & Velocity Sub-Stepping",
  summary:
    "Fast projectile firing at a thin static steel plate, comparing single-substep tunneling risk against multi-substep containment.",
  category: "collision",
  tags: ["collision", "substeps", "thin-wall", "tunneling"],
  learningObjective:
    "Compare substep counts when fast projectiles impact thin barriers.",
  requiredCapabilities: ["rigid-body-3d"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "substeps", label: "Velocity substeps", type: "number", default: 4, min: 1, max: 8, step: 1 },
    { key: "launchSpeed", label: "Projectile speed", type: "number", unit: "m/s", default: 28, min: 10, max: 60, step: 4 },
  ],
  presets: [
    { id: "reference", label: "Reference (4 Substeps, 28 m/s)", seed: 1, dt: 1 / 60, targetSteps: 120, params: { substeps: 4, launchSpeed: 28 }, isReference: true },
    { id: "single-substep", label: "1 Substep (Tunneling Risk)", seed: 1, dt: 1 / 60, targetSteps: 120, params: { substeps: 1, launchSpeed: 48 }, isReference: false },
  ],
  camera: { id: "side", label: "Side View", projection: "perspective", position: [0, 3, 12], target: [0, 2, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Fixed-Step Loops & Substeps", href: "docs/?doc=fixed-step-loops" }],
  relatedTests: ["cpp/tests/collision_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setVelocitySubSteps(Math.max(1, Math.round(Number(params.substeps ?? 4))));
    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE, nx: 0, ny: 1, nz: 0 });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x334155 });

    world.createBody({ id: 2, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.BOX, x: 2.0, y: 2.5, z: 0, width: 0.25, height: 5.0, depth: 5.0, restitution: 0.6 });
    ctx.registerVisual({ bodyId: 2, shape: "box", size: [0.25, 5.0, 5.0], colorHex: 0x64748b });

    world.createBody({
      id: 10,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      shape: SHAPES.SPHERE,
      x: -5.0,
      y: 2.5,
      z: 0,
      vx: Number(params.launchSpeed ?? 28),
      radius: 0.35,
      mass: 1.0,
      restitution: 0.6,
      canSleep: false,
    });
    ctx.registerVisual({ bodyId: 10, shape: "sphere", radius: 0.35, colorHex: 0xf43f5e });
  },
  measure(ctx) {
    const b = ctx.world.getBodyById(10);
    return { projectileX: b?.x ?? 0, projectileVx: b?.vx ?? 0 };
  },
  checkInvariants(ctx, step, m) {
    return [
      checkAllBodiesFinite(ctx.world, step),
      {
        id: "no-wall-tunnel",
        label: "Projectile stopped/reflected before wall x = 2.0 m",
        passed: (m.projectileX ?? 99) < 2.2,
        step,
        observed: m.projectileX ?? 99,
        expected: "< 2.2 m",
        unit: "m",
      },
    ];
  },
};

export const collisionFilterLayersScenario: ScenarioDefinition = {
  id: "collision-filter-layers",
  revision: 1,
  title: "Collision Filter Bitmask Layers",
  summary:
    "Red and blue spheres fall through selectively filtered platforms using categoryBits and maskBits so each color lands only on its matching deck.",
  category: "collision",
  tags: ["collision", "filters", "category-bits", "mask-bits"],
  learningObjective:
    "Verify pairwise bitwise collision filtering ((catA & maskB) && (catB & maskA)).",
  requiredCapabilities: ["rigid-body-3d"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "enableFiltering", label: "Enable layer filtering", type: "boolean", default: true },
  ],
  presets: [
    { id: "reference", label: "Reference (Filtered Decks)", seed: 1, dt: 1 / 60, targetSteps: 160, params: { enableFiltering: true }, isReference: true },
    { id: "unfiltered", label: "Unfiltered (All Collide on Top)", seed: 1, dt: 1 / 60, targetSteps: 160, params: { enableFiltering: false }, isReference: false },
  ],
  camera: { id: "front", label: "Front", projection: "perspective", position: [0, 4.5, 11], target: [0, 2.5, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Collisions & Filtering", href: "docs/?doc=collisions" }],
  relatedTests: ["cpp/tests/collision_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    const filtered = Boolean(params.enableFiltering ?? true);
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    // Upper deck: layer 0x0002 (blue only when filtered)
    world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      shape: SHAPES.BOX,
      x: 0,
      y: 3.0,
      z: 0,
      width: 8,
      height: 0.3,
      depth: 4,
      categoryBits: 0x0002,
      maskBits: filtered ? 0x0002 : 0xffff,
    });
    ctx.registerVisual({ bodyId: 1, shape: "box", size: [8, 0.3, 4], colorHex: 0x38bdf8 });

    // Lower deck: layer 0x0004 (red)
    world.createBody({
      id: 2,
      type: BODY_TYPES.FIXED_OBJECT,
      shape: SHAPES.BOX,
      x: 0,
      y: 0.5,
      z: 0,
      width: 8,
      height: 0.3,
      depth: 4,
      categoryBits: 0x0004,
      maskBits: 0xffff,
    });
    ctx.registerVisual({ bodyId: 2, shape: "box", size: [8, 0.3, 4], colorHex: 0xf43f5e });

    // Blue sphere (0x0002)
    world.createBody({
      id: 10,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      shape: SHAPES.SPHERE,
      x: -1.5,
      y: 5.5,
      z: 0,
      radius: 0.45,
      mass: 1.0,
      categoryBits: 0x0002,
      maskBits: 0xffff,
      canSleep: false,
    });
    ctx.registerVisual({ bodyId: 10, shape: "sphere", radius: 0.45, colorHex: 0x38bdf8 });

    // Red sphere (0x0004)
    world.createBody({
      id: 11,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      shape: SHAPES.SPHERE,
      x: 1.5,
      y: 5.5,
      z: 0,
      radius: 0.45,
      mass: 1.0,
      categoryBits: 0x0004,
      maskBits: filtered ? 0x0004 : 0xffff,
      canSleep: false,
    });
    ctx.registerVisual({ bodyId: 11, shape: "sphere", radius: 0.45, colorHex: 0xf43f5e });
    ctx.setMeta("filtered", filtered);
  },
  measure(ctx) {
    const blue = ctx.world.getBodyById(10);
    const red = ctx.world.getBodyById(11);
    return { blueY: blue?.y ?? 0, redY: red?.y ?? 0 };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    const filtered = ctx.getMeta<boolean>("filtered") ?? true;
    if (step >= 120 && filtered) {
      invs.push({
        id: "blue-on-upper-deck",
        label: "Blue sphere rests on upper deck (y > 3.2 m)",
        passed: (m.blueY ?? 0) > 3.2,
        step,
        observed: m.blueY ?? 0,
        expected: "> 3.2 m",
        unit: "m",
      });
      invs.push({
        id: "red-passed-to-lower-deck",
        label: "Red sphere passed through upper deck to lower deck (y < 2.2 m)",
        passed: (m.redY ?? 99) < 2.2 && (m.redY ?? 0) > 0.6,
        step,
        observed: m.redY ?? 99,
        expected: "0.6..2.2 m",
        unit: "m",
      });
    }
    return invs;
  },
};

export const COLLISION_EXTRA_SCENARIOS: ScenarioDefinition[] = [
  capsuleOnCapsuleCrossScenario,
  convexHullPolyhedraMixScenario,
  compoundLBracketInterlockScenario,
  thinWallHighSpeedSubstepsScenario,
  collisionFilterLayersScenario,
];
