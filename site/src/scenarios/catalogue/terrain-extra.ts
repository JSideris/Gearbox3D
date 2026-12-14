import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite } from "../metrics.js";
import type { ScenarioDefinition } from "../types.js";

const SOURCE = "site/src/scenarios/catalogue/terrain-extra.ts";

export const heightfieldHillDescentScenario: ScenarioDefinition = {
  id: "heightfield-hill-descent",
  revision: 1,
  title: "Heightfield Sloped Hill Descent",
  summary:
    "Mixed spheres, boxes, and capsules rolling down an undulating 13×13 Heightfield hillside exercising analytic grid-cell narrowphase.",
  category: "terrain",
  tags: ["terrain", "heightfield", "hill", "rolling"],
  learningObjective:
    "Verify smooth normal transitions across sloped Heightfield terrain cells.",
  requiredCapabilities: ["rigid-body-3d", "shape-heightfield"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "slopeFactor", label: "Hill slope steepness", type: "number", default: 0.32, min: 0.1, max: 0.55, step: 0.05 },
  ],
  presets: [
    { id: "reference", label: "Reference (Moderate Slope)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { slopeFactor: 0.32 }, isReference: true },
    { id: "steep-hill", label: "Steep Ridge (0.50)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { slopeFactor: 0.5 }, isReference: false },
  ],
  camera: { id: "overview", label: "Hillside 3/4", projection: "perspective", position: [12, 12, 16], target: [0, 2, 0], fov: 45 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Heightfields & Terrain", href: "docs/?doc=shapes" }],
  relatedTests: ["cpp/tests/collision_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    const slope = Number(params.slopeFactor ?? 0.32);
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    const rows = 13;
    const cols = 13;
    const cell = 1.8;
    const heights: number[] = [];
    for (let r = 0; r < rows; r++) {
      const z = (r - 6) * cell;
      for (let c = 0; c < cols; c++) {
        const x = (c - 6) * cell;
        heights.push(-slope * x + 0.35 * Math.sin(z * 0.45) + 4.5);
      }
    }
    const hf = world.createHeightfieldShape(rows, cols, cell, cell, heights);
    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.HEIGHTFIELD, shapeHandle: hf, sFriction: 0.45, kFriction: 0.4 });
    ctx.registerVisual({ bodyId: 1, shape: "heightfield", colorHex: 0x334155 });

    const ids: number[] = [];
    for (let i = 0; i < 8; i++) {
      const id = 10 + i;
      const z = (i - 3.5) * 1.6;
      world.createBody({
        id,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        shape: i % 2 === 0 ? SHAPES.SPHERE : SHAPES.BOX,
        x: -7.5,
        y: 8.5,
        z,
        radius: 0.48,
        width: 0.85,
        height: 0.85,
        depth: 0.85,
        mass: 1.5,
        sFriction: 0.45,
        kFriction: 0.4,
        canSleep: false,
      });
      ctx.registerVisual({ bodyId: id, shape: i % 2 === 0 ? "sphere" : "box", radius: 0.48, size: [0.85, 0.85, 0.85], colorHex: i % 2 === 0 ? 0x38bdf8 : 0xf59e0b });
      ids.push(id);
    }
    ctx.setMeta("ids", ids);
  },
  measure(ctx) {
    const ids = ctx.getMeta<number[]>("ids") ?? [];
    let meanX = 0;
    let minY = Infinity;
    for (const id of ids) {
      const b = ctx.world.getBodyById(id);
      if (b) {
        meanX += b.x;
        if (b.y < minY) minY = b.y;
      }
    }
    return { meanDownhillX: ids.length ? meanX / ids.length : 0, minY: Number.isFinite(minY) ? minY : 0 };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 160) {
      invs.push({
        id: "rolled-downhill",
        label: "Bodies progressed downhill along +X",
        passed: (m.meanDownhillX ?? -99) > -5.5 && (m.minY ?? -99) > -1.0,
        step,
        observed: m.meanDownhillX ?? -99,
        expected: "> -5.5 m",
        unit: "m",
      });
    }
    return invs;
  },
};

export const trimeshSpiralChuteScenario: ScenarioDefinition = {
  id: "trimesh-spiral-chute",
  revision: 1,
  title: "Triangle-Mesh Curved V-Chute",
  summary:
    "Spheres rolling along an indexed concave V-trough triangle mesh verifying static BVH triangle collision and active seam handling.",
  category: "terrain",
  tags: ["terrain", "triangle-mesh", "bvh", "chute"],
  learningObjective:
    "Verify smooth marble channeling along a sloped multi-triangle concave V-trough.",
  requiredCapabilities: ["rigid-body-3d", "shape-triangle-mesh"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "ballCount", label: "Marble count", type: "number", default: 6, min: 2, max: 12, step: 2 },
  ],
  presets: [
    { id: "reference", label: "Reference (6 Marbles)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { ballCount: 6 }, isReference: true },
    { id: "stream-12", label: "12-Marble Stream", seed: 1, dt: 1 / 60, targetSteps: 200, params: { ballCount: 12 }, isReference: false },
  ],
  camera: { id: "overview", label: "Chute 3/4", projection: "perspective", position: [6, 7, 12], target: [0, 2.5, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Triangle Meshes & ShapePool", href: "docs/?doc=shapes" }],
  relatedTests: ["cpp/tests/collision_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    // Build sloped V-chute triangle mesh (8 segments along X)
    const segs = 8;
    const verts: number[] = [];
    const idxs: number[] = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const x = -7 + t * 14;
      const yBase = 5.0 - t * 3.8;
      const zCurve = Math.sin(t * Math.PI) * 1.4;
      verts.push(x, yBase + 1.1, zCurve - 1.5);
      verts.push(x, yBase, zCurve);
      verts.push(x, yBase + 1.1, zCurve + 1.5);
    }
    for (let i = 0; i < segs; i++) {
      const a = i * 3;
      const b = (i + 1) * 3;
      idxs.push(a, a + 1, b + 1, a, b + 1, b);
      idxs.push(a + 1, a + 2, b + 2, a + 1, b + 2, b + 1);
    }
    const mesh = world.createTriangleMeshShape(verts, idxs);
    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.TRIANGLE_MESH, shapeHandle: mesh, sFriction: 0.25, kFriction: 0.2 });
    ctx.registerVisual({ bodyId: 1, shape: "mesh", colorHex: 0x475569 });

    const count = Math.round(Number(params.ballCount ?? 6));
    const ids: number[] = [];
    for (let i = 0; i < count; i++) {
      const id = 10 + i;
      world.createBody({ id, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.SPHERE, x: -6.2 + i * 0.65, y: 6.0 - i * 0.15, z: 0.1 * (i % 2 ? 1 : -1), radius: 0.36, mass: 1.0, sFriction: 0.25, kFriction: 0.2, restitution: 0.15, canSleep: false });
      ctx.registerVisual({ bodyId: id, shape: "sphere", radius: 0.36, colorHex: 0x38bdf8 });
      ids.push(id);
    }
    ctx.setMeta("ids", ids);
  },
  measure(ctx) {
    const ids = ctx.getMeta<number[]>("ids") ?? [];
    let meanX = 0;
    for (const id of ids) {
      const b = ctx.world.getBodyById(id);
      if (b) meanX += b.x;
    }
    return { meanChuteX: ids.length ? meanX / ids.length : 0 };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 160) {
      invs.push({
        id: "chute-progress",
        label: "Marbles channel forward along the V-chute",
        passed: (m.meanChuteX ?? -99) > -1.0,
        step,
        observed: m.meanChuteX ?? -99,
        expected: "> -1.0 m",
        unit: "m",
      });
    }
    return invs;
  },
};

export const trimeshStaircaseTumbleScenario: ScenarioDefinition = {
  id: "trimesh-staircase-tumble",
  revision: 1,
  title: "Triangle-Mesh Staircase Tumble",
  summary:
    "Rigid boxes and capsules tumbling down an indexed multi-step triangle-mesh staircase testing sharp 90° step edges.",
  category: "terrain",
  tags: ["terrain", "triangle-mesh", "staircase", "tumble"],
  learningObjective:
    "Verify non-penetrating edge contacts across stepped concave triangle geometry.",
  requiredCapabilities: ["rigid-body-3d", "shape-triangle-mesh"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "objectCount", label: "Tumbling bodies", type: "number", default: 8, min: 4, max: 16, step: 2 },
  ],
  presets: [
    { id: "reference", label: "Reference (8 Tumbling Bodies)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { objectCount: 8 }, isReference: true },
    { id: "crowd-14", label: "14-Body Cascade", seed: 1, dt: 1 / 60, targetSteps: 200, params: { objectCount: 14 }, isReference: false },
  ],
  camera: { id: "side", label: "Side 3/4", projection: "perspective", position: [8, 7, 12], target: [2, 2.5, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Triangle Meshes", href: "docs/?doc=shapes" }],
  relatedTests: ["cpp/tests/collision_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    // Build 6-step staircase as a triangle mesh
    const verts: number[] = [];
    const idxs: number[] = [];
    const steps = 6;
    const w = 5.0;
    for (let i = 0; i < steps; i++) {
      const x0 = -4 + i * 1.4;
      const x1 = x0 + 1.4;
      const yTop = (steps - i) * 0.7;
      const yBot = yTop - 0.7;
      const base = verts.length / 3;
      // Top tread
      verts.push(x0, yTop, -w * 0.5, x1, yTop, -w * 0.5, x1, yTop, w * 0.5, x0, yTop, w * 0.5);
      idxs.push(base, base + 3, base + 2, base, base + 2, base + 1);
      // Front riser
      const rBase = verts.length / 3;
      verts.push(x1, yTop, -w * 0.5, x1, yBot, -w * 0.5, x1, yBot, w * 0.5, x1, yTop, w * 0.5);
      idxs.push(rBase, rBase + 3, rBase + 2, rBase, rBase + 2, rBase + 1);
    }
    const mesh = world.createTriangleMeshShape(verts, idxs);
    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.TRIANGLE_MESH, shapeHandle: mesh, sFriction: 0.55, kFriction: 0.5 });
    ctx.registerVisual({ bodyId: 1, shape: "mesh", colorHex: 0x475569 });

    world.createBody({ id: 2, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE, nx: 0, ny: 1, nz: 0 });
    ctx.registerVisual({ bodyId: 2, shape: "plane", colorHex: 0x1e293b });

    const count = Math.round(Number(params.objectCount ?? 8));
    const ids: number[] = [];
    for (let i = 0; i < count; i++) {
      const id = 10 + i;
      world.createBody({
        id,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        shape: i % 2 === 0 ? SHAPES.BOX : SHAPES.CAPSULE,
        x: -3.2 + (i % 2) * 0.6,
        y: 5.5 + Math.floor(i / 2) * 0.9,
        z: ((i % 4) - 1.5) * 0.95,
        vx: 2.2,
        width: 0.7,
        height: 0.7,
        depth: 0.7,
        radius: 0.3,
        halfHeight: 0.35,
        mass: 1.4,
        sFriction: 0.55,
        kFriction: 0.5,
        canSleep: false,
      });
      ctx.registerVisual({ bodyId: id, shape: i % 2 === 0 ? "box" : "capsule", size: [0.7, 0.7, 0.7], radius: 0.3, halfHeight: 0.35, colorHex: i % 2 === 0 ? 0xf59e0b : 0x34d399 });
      ids.push(id);
    }
    ctx.setMeta("ids", ids);
  },
  measure(ctx) {
    const ids = ctx.getMeta<number[]>("ids") ?? [];
    let meanX = 0;
    for (const id of ids) {
      const b = ctx.world.getBodyById(id);
      if (b) meanX += b.x;
    }
    return { meanTumbleX: ids.length ? meanX / ids.length : 0 };
  },
  checkInvariants(ctx, step, m) {
    return [
      checkAllBodiesFinite(ctx.world, step),
      {
        id: "tumbled-down-stairs",
        label: "Bodies advanced down the staircase",
        passed: step < 120 || (m.meanTumbleX ?? -99) > -1.0,
        step,
        observed: m.meanTumbleX ?? -99,
        expected: "> -1.0 m",
        unit: "m",
      },
    ];
  },
};

export const heightfieldCraterImpactScenario: ScenarioDefinition = {
  id: "heightfield-crater-impact",
  revision: 1,
  title: "Heightfield Crater Basin Impact",
  summary:
    "Heavy boulder slamming into debris resting inside a rimmed 13×13 Heightfield impact crater.",
  category: "terrain",
  tags: ["terrain", "heightfield", "crater", "impact"],
  learningObjective:
    "Verify high-energy impact containment inside a raised-rim Heightfield crater.",
  requiredCapabilities: ["rigid-body-3d", "shape-heightfield"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "boulderMass", label: "Boulder mass", type: "number", unit: "kg", default: 18, min: 5, max: 40, step: 5 },
  ],
  presets: [
    { id: "reference", label: "Reference (18 kg Boulder)", seed: 1, dt: 1 / 60, targetSteps: 160, params: { boulderMass: 18 }, isReference: true },
    { id: "heavy-meteor", label: "Heavy Impactor (35 kg)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { boulderMass: 35 }, isReference: false },
  ],
  camera: { id: "overview", label: "Crater 3/4", projection: "perspective", position: [10, 9, 12], target: [0, 1.5, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Heightfields", href: "docs/?doc=shapes" }],
  relatedTests: ["cpp/tests/collision_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    const n = 13;
    const cell = 1.4;
    const heights: number[] = [];
    for (let r = 0; r < n; r++) {
      const z = (r - 6) * cell;
      for (let c = 0; c < n; c++) {
        const x = (c - 6) * cell;
        const rad = Math.hypot(x, z);
        const h = rad < 4.5 ? 0.14 * rad * rad : 2.8 * Math.exp(-Math.pow((rad - 4.8) / 2.2, 2));
        heights.push(h);
      }
    }
    const hf = world.createHeightfieldShape(n, n, cell, cell, heights);
    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.HEIGHTFIELD, shapeHandle: hf, sFriction: 0.6, kFriction: 0.55 });
    ctx.registerVisual({ bodyId: 1, shape: "heightfield", colorHex: 0x334155 });

    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * Math.PI * 2;
      const id = 10 + i;
      world.createBody({ id, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.BOX, x: Math.cos(ang) * 1.6, y: 1.5, z: Math.sin(ang) * 1.6, width: 0.65, height: 0.65, depth: 0.65, mass: 1.0, canSleep: false });
      ctx.registerVisual({ bodyId: id, shape: "box", size: [0.65, 0.65, 0.65], colorHex: 0x38bdf8 });
    }

    world.createBody({ id: 50, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.SPHERE, x: 0, y: 8.5, z: 0, vy: -8.0, radius: 1.0, mass: Number(params.boulderMass ?? 18), restitution: 0.25, canSleep: false });
    ctx.registerVisual({ bodyId: 50, shape: "sphere", radius: 1.0, colorHex: 0xf43f5e });
  },
  measure(ctx) {
    const boulder = ctx.world.getBodyById(50);
    return { boulderY: boulder?.y ?? 0 };
  },
  checkInvariants(ctx, step, m) {
    return [
      checkAllBodiesFinite(ctx.world, step),
      {
        id: "boulder-contained",
        label: "Impactor boulder caught by crater floor (y > -0.5 m)",
        passed: (m.boulderY ?? -99) > -0.5,
        step,
        observed: m.boulderY ?? -99,
        expected: "> -0.5 m",
        unit: "m",
      },
    ];
  },
};

export const mixedTerrainBridgeScenario: ScenarioDefinition = {
  id: "mixed-terrain-bridge",
  revision: 1,
  title: "Heightfield Canyon & Articulated Plank Bridge",
  summary:
    "Hinge-linked timber planks spanning a 9×9 Heightfield canyon supporting a rolling weighted cart.",
  category: "terrain",
  tags: ["terrain", "heightfield", "bridge", "hinge-joint"],
  learningObjective:
    "Combine static Heightfield banks with dynamic articulated bridge planks under rolling load.",
  requiredCapabilities: ["rigid-body-3d", "shape-heightfield", "joints-hinge"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "cartMass", label: "Crossing sphere mass", type: "number", unit: "kg", default: 6.0, min: 1, max: 20, step: 2 },
  ],
  presets: [
    { id: "reference", label: "Reference (6 kg Crossing Load)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { cartMass: 6.0 }, isReference: true },
    { id: "heavy-load", label: "Heavy 16 kg Crossing Load", seed: 1, dt: 1 / 60, targetSteps: 180, params: { cartMass: 16.0 }, isReference: false },
  ],
  camera: { id: "side", label: "Bridge 3/4", projection: "perspective", position: [0, 6.5, 13], target: [0, 2.5, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Heightfields & Joints", href: "docs/?doc=joints" }],
  relatedTests: ["cpp/tests/phase_c_joints_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setVelocityIterations(14);
    world.setPositionIterations(5);

    const n = 9;
    const cell = 2.0;
    const heights: number[] = [];
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const x = (c - 4) * cell;
        heights.push(Math.abs(x) >= 3.5 ? 3.0 : 0.2);
      }
    }
    const hf = world.createHeightfieldShape(n, n, cell, cell, heights);
    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.HEIGHTFIELD, shapeHandle: hf, sFriction: 0.7, kFriction: 0.65 });
    ctx.registerVisual({ bodyId: 1, shape: "heightfield", colorHex: 0x334155 });

    const leftAnchor = world.createBody({ id: 2, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.BOX, x: -3.6, y: 3.1, z: 0, width: 0.6, height: 0.3, depth: 2.2 });
    const rightAnchor = world.createBody({ id: 3, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.BOX, x: 3.6, y: 3.1, z: 0, width: 0.6, height: 0.3, depth: 2.2 });
    ctx.registerVisual({ bodyId: 2, shape: "box", size: [0.6, 0.3, 2.2], colorHex: 0x64748b });
    ctx.registerVisual({ bodyId: 3, shape: "box", size: [0.6, 0.3, 2.2], colorHex: 0x64748b });

    let prev = leftAnchor;
    const planks = 6;
    const span = 6.6;
    const pw = span / planks;
    for (let i = 0; i < planks; i++) {
      const id = 10 + i;
      const cx = -3.3 + (i + 0.5) * pw;
      const plank = world.createBody({ id, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.BOX, x: cx, y: 3.1, z: 0, width: pw - 0.04, height: 0.24, depth: 2.0, mass: 2.5, sFriction: 0.7, kFriction: 0.65, canSleep: false });
      ctx.registerVisual({ bodyId: id, shape: "box", size: [pw - 0.04, 0.24, 2.0], colorHex: 0xf59e0b });
      world.createHingeJoint(prev, plank, { worldAnchor: { x: cx - pw * 0.5, y: 3.1, z: 0 }, worldAxis: { x: 0, y: 0, z: 1 } });
      prev = plank;
    }
    world.createHingeJoint(prev, rightAnchor, { worldAnchor: { x: 3.3, y: 3.1, z: 0 }, worldAxis: { x: 0, y: 0, z: 1 } });

    world.createBody({ id: 50, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.SPHERE, x: -4.8, y: 3.85, z: 0, vx: 4.5, radius: 0.55, mass: Number(params.cartMass ?? 6.0), sFriction: 0.6, kFriction: 0.55, canSleep: false });
    ctx.registerVisual({ bodyId: 50, shape: "sphere", radius: 0.55, colorHex: 0x38bdf8 });
  },
  measure(ctx) {
    const cart = ctx.world.getBodyById(50);
    const midPlank = ctx.world.getBodyById(13);
    return { cartX: cart?.x ?? 0, cartY: cart?.y ?? 0, midPlankY: midPlank?.y ?? 0 };
  },
  checkInvariants(ctx, step, m) {
    return [
      checkAllBodiesFinite(ctx.world, step),
      {
        id: "bridge-supported-load",
        label: "Bridge mid-span remains suspended above canyon floor (y > 1.8 m)",
        passed: (m.midPlankY ?? 0) > 1.8,
        step,
        observed: m.midPlankY ?? 0,
        expected: "> 1.8 m",
        unit: "m",
      },
    ];
  },
};

export const TERRAIN_EXTRA_SCENARIOS: ScenarioDefinition[] = [
  heightfieldHillDescentScenario,
  trimeshSpiralChuteScenario,
  trimeshStaircaseTumbleScenario,
  heightfieldCraterImpactScenario,
  mixedTerrainBridgeScenario,
];
