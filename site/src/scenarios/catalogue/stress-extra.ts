import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite, quatFromAxisAngle } from "../metrics.js";
import type { ScenarioDefinition } from "../types.js";

const SOURCE = "site/src/scenarios/catalogue/stress-extra.ts";

export const denseSphereHopperScenario: ScenarioDefinition = {
  id: "dense-sphere-hopper",
  revision: 1,
  title: "Dense Sphere Funnel Hopper (120 Spheres)",
  summary:
    "120 spheres pouring through angled funnel walls into a lower bin exercising dense multi-sphere contact clustering.",
  category: "stress",
  tags: ["stress", "hopper", "spheres", "contacts"],
  learningObjective:
    "Stress-test contact manifold throughput under converging funnel pressure.",
  requiredCapabilities: ["rigid-body-3d"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "sphereCount", label: "Sphere count", type: "number", default: 120, min: 40, max: 180, step: 20 },
  ],
  presets: [
    { id: "reference", label: "Reference (120 Spheres)", seed: 1, dt: 1 / 60, targetSteps: 150, params: { sphereCount: 120 }, isReference: true },
    { id: "heavy-180", label: "Heavy Hopper (180 Spheres)", seed: 1, dt: 1 / 60, targetSteps: 150, params: { sphereCount: 180 }, isReference: false },
  ],
  camera: { id: "overview", label: "Overview", projection: "perspective", position: [10, 9, 14], target: [0, 4, 0], fov: 45 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Performance & Scaling", href: "docs/?doc=performance" }],
  relatedTests: ["cpp/tests/solver_tests.cpp"],
  setup(ctx) {
    const { world, params, rng } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE, nx: 0, ny: 1, nz: 0 });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x334155 });

    const qL = quatFromAxisAngle(0, 0, 1, -0.55);
    const qR = quatFromAxisAngle(0, 0, 1, 0.55);
    world.createBody({ id: 2, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.BOX, x: -3.2, y: 5.0, z: 0, qx: qL[0], qy: qL[1], qz: qL[2], qw: qL[3], width: 5.5, height: 0.35, depth: 6.0 });
    world.createBody({ id: 3, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.BOX, x: 3.2, y: 5.0, z: 0, qx: qR[0], qy: qR[1], qz: qR[2], qw: qR[3], width: 5.5, height: 0.35, depth: 6.0 });
    ctx.registerVisual({ bodyId: 2, shape: "box", size: [5.5, 0.35, 6.0], colorHex: 0x64748b });
    ctx.registerVisual({ bodyId: 3, shape: "box", size: [5.5, 0.35, 6.0], colorHex: 0x64748b });

    const count = Math.round(Number(params.sphereCount ?? 120));
    for (let i = 0; i < count; i++) {
      const id = 10 + i;
      world.createBody({
        id,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        shape: SHAPES.SPHERE,
        x: ((i % 6) - 2.5) * 0.85 + (rng.next() - 0.5) * 0.12,
        y: 6.5 + Math.floor(i / 24) * 0.9,
        z: (Math.floor(i / 6) % 4 - 1.5) * 0.85,
        radius: 0.36,
        mass: 1.0,
        restitution: 0.1,
        sFriction: 0.35,
        kFriction: 0.3,
        canSleep: false,
      });
      ctx.registerVisual({ bodyId: id, shape: "sphere", radius: 0.36, colorHex: 0x38bdf8 });
    }
    ctx.setMeta("count", count);
  },
  measure(ctx) {
    const count = ctx.getMeta<number>("count") ?? 120;
    let belowHopper = 0;
    for (let i = 0; i < count; i++) {
      const b = ctx.world.getBodyById(10 + i);
      if (b && b.y < 3.8) belowHopper++;
    }
    return { spheresDischarged: belowHopper, totalSpheres: count };
  },
  checkInvariants(ctx, step, m) {
    return [
      checkAllBodiesFinite(ctx.world, step),
      {
        id: "hopper-flowing",
        label: "Spheres discharge cleanly through funnel throat",
        passed: step < 120 || (m.spheresDischarged ?? 0) >= 15,
        step,
        observed: m.spheresDischarged ?? 0,
        expected: ">= 15 discharged",
      },
    ];
  },
};

export const tallJengaTower12Scenario: ScenarioDefinition = {
  id: "tall-jenga-tower-12",
  revision: 1,
  title: "12-Layer Cross-Stacked Jenga Tower (36 Blocks)",
  summary:
    "12 alternating 3-block layers (36 narrow blocks) testing high-stack contact stability and persistent manifold warm-starting.",
  category: "stress",
  tags: ["stress", "jenga", "stacking", "manifolds"],
  learningObjective:
    "Verify 12-story alternating block tower stays upright under persistent 4-point box manifolds.",
  requiredCapabilities: ["rigid-body-3d"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "layers", label: "Tower layers", type: "number", default: 12, min: 6, max: 16, step: 2 },
  ],
  presets: [
    { id: "reference", label: "Reference (12 Layers / 36 Blocks)", seed: 1, dt: 1 / 60, targetSteps: 160, params: { layers: 12 }, isReference: true },
    { id: "tower-16", label: "Tall 16-Layer Tower (48 Blocks)", seed: 1, dt: 1 / 60, targetSteps: 160, params: { layers: 16 }, isReference: false },
  ],
  camera: { id: "quarter", label: "3/4 View", projection: "perspective", position: [6, 6.5, 8], target: [0, 3.2, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Persistent Contact Manifolds", href: "research/?article=persistent-contact-manifolds" }],
  relatedTests: ["cpp/tests/solver_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    const layers = Math.round(Number(params.layers ?? 12));
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setVelocityIterations(14);
    world.setPositionIterations(5);

    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE, nx: 0, ny: 1, nz: 0, sFriction: 0.8, kFriction: 0.75 });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x334155 });

    const bh = 0.45;
    const bw = 0.72;
    const bl = 2.22;
    let id = 10;
    let topId = 10;
    for (let layer = 0; layer < layers; layer++) {
      const y = bh * 0.5 + layer * bh;
      const alongX = layer % 2 === 0;
      for (let k = -1; k <= 1; k++) {
        const cur = id++;
        topId = cur;
        world.createBody({
          id: cur,
          type: BODY_TYPES.DYNAMIC_OBJECT,
          shape: SHAPES.BOX,
          x: alongX ? 0 : k * (bw + 0.02),
          y,
          z: alongX ? k * (bw + 0.02) : 0,
          width: alongX ? bl : bw,
          height: bh,
          depth: alongX ? bw : bl,
          mass: 1.0,
          sFriction: 0.8,
          kFriction: 0.75,
          restitution: 0.0,
          canSleep: false,
        });
        ctx.registerVisual({ bodyId: cur, shape: "box", size: [alongX ? bl : bw, bh, alongX ? bw : bl], colorHex: layer % 2 === 0 ? 0xf59e0b : 0x38bdf8 });
      }
    }
    ctx.setMeta("topId", topId);
    ctx.setMeta("expectedTopY", layers * bh - bh * 0.5);
  },
  measure(ctx) {
    const top = ctx.world.getBodyById(ctx.getMeta<number>("topId") ?? 45);
    return { topBlockY: top?.y ?? 0, expectedTopY: ctx.getMeta<number>("expectedTopY") ?? 5.1 };
  },
  checkInvariants(ctx, step, m) {
    return [
      checkAllBodiesFinite(ctx.world, step),
      {
        id: "jenga-upright",
        label: "12-layer tower stays standing near initial height",
        passed: (m.topBlockY ?? 0) > (m.expectedTopY ?? 5.1) * 0.85,
        step,
        observed: m.topBlockY ?? 0,
        expected: `> ${((m.expectedTopY ?? 5.1) * 0.85).toFixed(2)} m`,
        unit: "m",
      },
    ];
  },
};

export const springClothCurtainScenario: ScenarioDefinition = {
  id: "spring-cloth-curtain",
  revision: 1,
  title: "6×6 Spring-Lattice Cloth Curtain",
  summary:
    "36-node mass-spring curtain suspended from its top edge swaying in wind, testing interleaved soft SpringJoint solver stability.",
  category: "stress",
  tags: ["stress", "cloth", "spring-joint", "lattice"],
  learningObjective:
    "Demonstrate high-count velocity-space soft SpringJoint grids solved cleanly in interleaved PGS order.",
  requiredCapabilities: ["rigid-body-3d", "joints-spring"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "springFreq", label: "Cloth spring frequency", type: "number", unit: "Hz", default: 7.5, min: 3, max: 14, step: 1.5 },
  ],
  presets: [
    { id: "reference", label: "Reference (6×6 Spring Lattice)", seed: 1, dt: 1 / 60, targetSteps: 160, params: { springFreq: 7.5 }, isReference: true },
    { id: "soft-drape", label: "Soft Stretchy Drape (3.5 Hz)", seed: 1, dt: 1 / 60, targetSteps: 160, params: { springFreq: 3.5 }, isReference: false },
  ],
  camera: { id: "front", label: "Front", projection: "perspective", position: [2, 5.5, 10], target: [0, 4.0, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Interleaved PGS Springs", href: "research/?article=interleaved-pgs-springs" }],
  relatedTests: ["cpp/tests/phase_c_joints_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    const freq = Number(params.springFreq ?? 7.5);
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setVelocityIterations(10);
    world.setPositionIterations(3);

    const rows = 6;
    const cols = 6;
    const stepLen = 0.8;
    const grid: Array<ReturnType<typeof world.createBody>> = [];

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const id = 10 + r * cols + c;
        const x = (c - (cols - 1) * 0.5) * stepLen;
        const y = 6.5 - r * stepLen;
        const z = r === rows - 1 ? 0.6 : 0;
        const b = world.createBody({
          id,
          type: r === 0 ? BODY_TYPES.FIXED_OBJECT : BODY_TYPES.DYNAMIC_OBJECT,
          shape: SHAPES.SPHERE,
          x,
          y,
          z,
          radius: 0.16,
          mass: 0.4,
          linearDamping: 0.25,
          canSleep: false,
          categoryBits: 0x0002,
          maskBits: 0x0001,
        });
        ctx.registerVisual({ bodyId: id, shape: "sphere", radius: 0.16, colorHex: r === 0 ? 0xf59e0b : 0x38bdf8 });
        grid.push(b);
      }
    }

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cur = grid[r * cols + c];
        if (c + 1 < cols) {
          world.createSpringJoint(cur, grid[r * cols + c + 1], { length: stepLen, frequencyHz: freq, dampingRatio: 0.7 });
        }
        if (r + 1 < rows) {
          world.createSpringJoint(cur, grid[(r + 1) * cols + c], { length: stepLen, frequencyHz: freq, dampingRatio: 0.7 });
        }
      }
    }
  },
  measure(ctx) {
    const bottomCenter = ctx.world.getBodyById(10 + 5 * 6 + 3);
    return { bottomNodeY: bottomCenter?.y ?? 0 };
  },
  checkInvariants(ctx, step, m) {
    return [
      checkAllBodiesFinite(ctx.world, step),
      {
        id: "cloth-suspended",
        label: "Bottom cloth edge remains suspended (y > 1.2 m)",
        passed: (m.bottomNodeY ?? -99) > 1.2,
        step,
        observed: m.bottomNodeY ?? -99,
        expected: "> 1.2 m",
        unit: "m",
      },
    ];
  },
};

export const dominoGridAvalancheScenario: ScenarioDefinition = {
  id: "domino-grid-avalanche",
  revision: 1,
  title: "64-Domino Branching Grid Avalanche",
  summary:
    "8×8 grid of 64 domino tiles toppled from one corner in an expanding 2D shockwave.",
  category: "stress",
  tags: ["stress", "dominoes", "avalanche", "contacts"],
  learningObjective:
    "Observe broadphase + narrowphase scaling across an expanding 64-body colliding wavefront.",
  requiredCapabilities: ["rigid-body-3d"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "gridSide", label: "Grid side length", type: "number", default: 8, min: 4, max: 10, step: 2 },
  ],
  presets: [
    { id: "reference", label: "Reference (8×8 = 64 Tiles)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { gridSide: 8 }, isReference: true },
    { id: "grid-100", label: "10×10 = 100 Tiles", seed: 1, dt: 1 / 60, targetSteps: 180, params: { gridSide: 10 }, isReference: false },
  ],
  camera: { id: "overview", label: "Overview", projection: "perspective", position: [9, 9, 11], target: [0, 1, 0], fov: 45 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Performance & Scaling", href: "docs/?doc=performance" }],
  relatedTests: ["cpp/tests/solver_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    const n = Math.round(Number(params.gridSide ?? 8));
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE, nx: 0, ny: 1, nz: 0, sFriction: 0.7, kFriction: 0.65 });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x334155 });

    const ids: number[] = [];
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const id = 10 + r * n + c;
        world.createBody({
          id,
          type: BODY_TYPES.DYNAMIC_OBJECT,
          shape: SHAPES.BOX,
          x: (c - (n - 1) * 0.5) * 0.78,
          y: 0.75,
          z: (r - (n - 1) * 0.5) * 0.85,
          width: 0.18,
          height: 1.5,
          depth: 0.68,
          mass: 1.0,
          sFriction: 0.7,
          kFriction: 0.65,
          canSleep: false,
        });
        ctx.registerVisual({ bodyId: id, shape: "box", size: [0.18, 1.5, 0.68], colorHex: 0x38bdf8 });
        ids.push(id);
      }
    }
    world.createBody({ id: 2, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.SPHERE, x: -(n * 0.5) * 0.9 - 1.2, y: 1.1, z: 0, vx: 8.5, radius: 0.55, mass: 5.0, canSleep: false });
    ctx.registerVisual({ bodyId: 2, shape: "sphere", radius: 0.55, colorHex: 0xf43f5e });
    ctx.setMeta("ids", ids);
  },
  measure(ctx) {
    const ids = ctx.getMeta<number[]>("ids") ?? [];
    let toppled = 0;
    for (const id of ids) {
      const b = ctx.world.getBodyById(id);
      if (b && b.y < 0.55) toppled++;
    }
    return { toppledTiles: toppled };
  },
  checkInvariants(ctx, step, m) {
    return [
      checkAllBodiesFinite(ctx.world, step),
      {
        id: "avalanche-triggered",
        label: "Domino avalanche toppled >= 12 tiles",
        passed: step < 160 || (m.toppledTiles ?? 0) >= 12,
        step,
        observed: m.toppledTiles ?? 0,
        expected: ">= 12 tiles",
      },
    ];
  },
};

export const ragdollCascadeStairsScenario: ScenarioDefinition = {
  id: "ragdoll-cascade-stairs",
  revision: 1,
  title: "Articulated Ragdoll Staircase Cascade",
  summary:
    "Five 6-body articulated ragdolls linked with BallSocketJoints and HingeJoints tumbling down stepped ledges.",
  category: "stress",
  tags: ["stress", "ragdoll", "joints", "stairs"],
  learningObjective:
    "Verify multi-ragdoll joint + contact stability under repeated high-impact tumbles.",
  requiredCapabilities: ["rigid-body-3d", "joints-ball-socket", "joints-hinge"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "ragdollCount", label: "Ragdoll count", type: "number", default: 5, min: 2, max: 8, step: 1 },
  ],
  presets: [
    { id: "reference", label: "Reference (5 Ragdolls)", seed: 1, dt: 1 / 60, targetSteps: 160, params: { ragdollCount: 5 }, isReference: true },
    { id: "crowd-8", label: "8-Ragdoll Crowd", seed: 1, dt: 1 / 60, targetSteps: 160, params: { ragdollCount: 8 }, isReference: false },
  ],
  camera: { id: "side", label: "Side 3/4", projection: "perspective", position: [9, 8, 12], target: [2, 3, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Joints & Articulations", href: "docs/?doc=joints" }],
  relatedTests: ["cpp/tests/phase_c_joints_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setVelocityIterations(10);
    world.setPositionIterations(4);

    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE, nx: 0, ny: 1, nz: 0 });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x334155 });

    for (let s = 0; s < 5; s++) {
      const id = 2 + s;
      world.createBody({ id, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.BOX, x: -3 + s * 1.6, y: 3.5 - s * 0.7, z: 0, width: 1.6, height: 0.6, depth: 8.0 });
      ctx.registerVisual({ bodyId: id, shape: "box", size: [1.6, 0.6, 8.0], colorHex: 0x475569 });
    }

    const count = Math.round(Number(params.ragdollCount ?? 5));
    let nextId = 20;
    for (let r = 0; r < count; r++) {
      const cx = -3.2 + (r % 2) * 0.7;
      const cy = 5.4 + Math.floor(r / 2) * 1.4;
      const cz = (r - (count - 1) * 0.5) * 1.35;
      const torso = world.createBody({ id: nextId++, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.BOX, x: cx, y: cy, z: cz, vx: 2.2, width: 0.5, height: 0.8, depth: 0.28, mass: 4, canSleep: false });
      const head = world.createBody({ id: nextId++, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.SPHERE, x: cx, y: cy + 0.65, z: cz, vx: 2.2, radius: 0.22, mass: 1.2, canSleep: false });
      const legL = world.createBody({ id: nextId++, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.BOX, x: cx, y: cy - 0.78, z: cz - 0.16, vx: 2.2, width: 0.2, height: 0.7, depth: 0.2, mass: 1.5, canSleep: false });
      const legR = world.createBody({ id: nextId++, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.BOX, x: cx, y: cy - 0.78, z: cz + 0.16, vx: 2.2, width: 0.2, height: 0.7, depth: 0.2, mass: 1.5, canSleep: false });
      ctx.registerVisual({ bodyId: torso.id!, shape: "box", size: [0.5, 0.8, 0.28], colorHex: 0x38bdf8 });
      ctx.registerVisual({ bodyId: head.id!, shape: "sphere", radius: 0.22, colorHex: 0xf59e0b });
      ctx.registerVisual({ bodyId: legL.id!, shape: "box", size: [0.2, 0.7, 0.2], colorHex: 0x818cf8 });
      ctx.registerVisual({ bodyId: legR.id!, shape: "box", size: [0.2, 0.7, 0.2], colorHex: 0x818cf8 });
      world.createBallSocketJoint(torso, head, { worldAnchor: { x: cx, y: cy + 0.42, z: cz } });
      world.createHingeJoint(torso, legL, { worldAnchor: { x: cx, y: cy - 0.42, z: cz - 0.16 }, worldAxis: { x: 0, y: 0, z: 1 } });
      world.createHingeJoint(torso, legR, { worldAnchor: { x: cx, y: cy - 0.42, z: cz + 0.16 }, worldAxis: { x: 0, y: 0, z: 1 } });
    }
  },
  measure(ctx) {
    return { bodyCount: ctx.world.getBodyCount() };
  },
  checkInvariants(ctx, step) {
    return [checkAllBodiesFinite(ctx.world, step)];
  },
};

export const sleepingCity200Scenario: ScenarioDefinition = {
  id: "sleeping-city-200",
  revision: 1,
  title: "Sleeping City Skyline (160 Blocks + Sleep Deactivation)",
  summary:
    "40 independent 4-story towers (160 dynamic boxes) settling rapidly into island sleep to verify near-zero idle solver cost.",
  category: "stress",
  tags: ["stress", "sleeping", "islands", "city"],
  learningObjective:
    "Observe automatic island sleeping across 40 separate multi-story stacks.",
  requiredCapabilities: ["rigid-body-3d"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "towerCount", label: "Number of 4-story towers", type: "number", default: 40, min: 16, max: 50, step: 4 },
  ],
  presets: [
    { id: "reference", label: "Reference (40 Towers / 160 Blocks)", seed: 1, dt: 1 / 60, targetSteps: 200, params: { towerCount: 40 }, isReference: true },
    { id: "city-200", label: "Full 50 Towers (200 Blocks)", seed: 1, dt: 1 / 60, targetSteps: 200, params: { towerCount: 50 }, isReference: false },
  ],
  camera: { id: "overview", label: "Skyline 3/4", projection: "perspective", position: [16, 12, 20], target: [0, 2, 0], fov: 45 },
  defaultOverlays: { collisionShapes: true, sleepingState: true },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Performance & Sleeping", href: "docs/?doc=performance" }],
  relatedTests: ["cpp/tests/solver_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    const towers = Math.round(Number(params.towerCount ?? 40));
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setVelocityIterations(10);
    world.setPositionIterations(4);
    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE, nx: 0, ny: 1, nz: 0, sFriction: 0.8, kFriction: 0.75, restitution: 0.0 });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x334155 });

    const cols = 8;
    let id = 10;
    for (let t = 0; t < towers; t++) {
      const gx = (t % cols) - (cols - 1) * 0.5;
      const gz = Math.floor(t / cols) - 2.0;
      for (let h = 0; h < 4; h++) {
        const cur = id++;
        world.createBody({ id: cur, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.BOX, x: gx * 2.5, y: 0.5 + h * 1.0, z: gz * 2.5, width: 1.0, height: 1.0, depth: 1.0, mass: 1.0, sFriction: 0.8, kFriction: 0.75, restitution: 0.0, canSleep: true, sleepTimeRequired: 0.3 });
        ctx.registerVisual({ bodyId: cur, shape: "box", size: [1.0, 1.0, 1.0], colorHex: h === 3 ? 0x38bdf8 : 0x64748b });
      }
    }
  },
  measure(ctx) {
    let sleeping = 0;
    ctx.world.iterateBodies((b) => {
      if (b.type === BODY_TYPES.DYNAMIC_OBJECT && b.isSleeping) sleeping++;
    });
    return { sleepingBodies: sleeping, totalBodies: ctx.world.getBodyCount() };
  },
  checkInvariants(ctx, step, m) {
    return [
      checkAllBodiesFinite(ctx.world, step),
      {
        id: "city-asleep",
        label: "Majority of resting city blocks enter sleep state",
        passed: step < 180 || (m.sleepingBodies ?? 0) >= 80,
        step,
        observed: m.sleepingBodies ?? 0,
        expected: ">= 80 sleeping",
      },
    ];
  },
};

export const mixedConvexTumblerScenario: ScenarioDefinition = {
  id: "mixed-convex-tumbler",
  revision: 1,
  title: "Rotating Drum Mixed Convex Tumbler (60 Shapes)",
  summary:
    "60 mixed boxes, spheres, capsules, and convex hulls churning inside a continuously rotating kinematic drum.",
  category: "stress",
  tags: ["stress", "tumbler", "convex-hull", "kinematic"],
  learningObjective:
    "Stress-test continuous sliding and tumbling contacts across all primitive and convex-hull collision pairs.",
  requiredCapabilities: ["rigid-body-3d", "shape-convex-hull"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "drumOmega", label: "Drum angular speed", type: "number", unit: "rad/s", default: 0.85, min: 0.2, max: 2.0, step: 0.15 },
  ],
  presets: [
    { id: "reference", label: "Reference (0.85 rad/s Tumbler)", seed: 1, dt: 1 / 60, targetSteps: 160, params: { drumOmega: 0.85 }, isReference: true },
    { id: "fast-spin", label: "Fast Tumbler (1.6 rad/s)", seed: 1, dt: 1 / 60, targetSteps: 160, params: { drumOmega: 1.6 }, isReference: false },
  ],
  camera: { id: "front", label: "Front", projection: "perspective", position: [0, 5, 14], target: [0, 4.5, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Shapes & ShapePool", href: "docs/?doc=shapes" }],
  relatedTests: ["cpp/tests/collision_tests.cpp"],
  setup(ctx) {
    const { world, params, rng } = ctx;
    const wz = Number(params.drumOmega ?? 0.85);
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    // Kinematic square drum compound body rotating around Z
    world.createBody({
      id: 1,
      type: BODY_TYPES.KINEMATIC_OBJECT,
      x: 0,
      y: 4.8,
      z: 0,
      wz,
      fixtures: [
        { shape: SHAPES.BOX, localX: 0, localY: -3.4, localZ: 0, width: 7.4, height: 0.45, depth: 4.0, sFriction: 0.7, kFriction: 0.65 },
        { shape: SHAPES.BOX, localX: 0, localY: 3.4, localZ: 0, width: 7.4, height: 0.45, depth: 4.0, sFriction: 0.7, kFriction: 0.65 },
        { shape: SHAPES.BOX, localX: -3.4, localY: 0, localZ: 0, width: 0.45, height: 7.4, depth: 4.0, sFriction: 0.7, kFriction: 0.65 },
        { shape: SHAPES.BOX, localX: 3.4, localY: 0, localZ: 0, width: 0.45, height: 7.4, depth: 4.0, sFriction: 0.7, kFriction: 0.65 },
      ],
    });
    ctx.registerVisual({ bodyId: 1, shape: "compound", colorHex: 0x475569 });

    // Front & back clear retaining walls (fixed)
    world.createBody({ id: 2, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.BOX, x: 0, y: 4.8, z: -2.2, width: 8.5, height: 8.5, depth: 0.3 });
    world.createBody({ id: 3, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.BOX, x: 0, y: 4.8, z: 2.2, width: 8.5, height: 8.5, depth: 0.3 });
    ctx.registerVisual({ bodyId: 2, shape: "box", size: [8.5, 8.5, 0.3], colorHex: 0x1e293b, hiddenInShowcase: true });
    ctx.registerVisual({ bodyId: 3, shape: "box", size: [8.5, 8.5, 0.3], colorHex: 0x1e293b, hiddenInShowcase: true });

    const hull = world.createConvexHullShape([
      0.35, 0, 0, -0.35, 0, 0, 0, 0.42, 0, 0, -0.42, 0, 0, 0, 0.35, 0, 0, -0.35,
    ]);
    for (let i = 0; i < 60; i++) {
      const id = 10 + i;
      const kind = i % 3;
      const x = ((i % 6) - 2.5) * 0.85;
      const y = 2.6 + Math.floor(i / 12) * 0.85;
      const z = (Math.floor(i / 6) % 2 - 0.5) * 1.3 + (rng.next() - 0.5) * 0.1;
      world.createBody({
        id,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        shape: kind === 0 ? SHAPES.SPHERE : kind === 1 ? SHAPES.BOX : SHAPES.CONVEX_HULL,
        shapeHandle: kind === 2 ? hull : undefined,
        x,
        y,
        z,
        radius: 0.32,
        width: 0.58,
        height: 0.58,
        depth: 0.58,
        mass: 1.0,
        sFriction: 0.6,
        kFriction: 0.55,
        canSleep: false,
      });
      ctx.registerVisual({ bodyId: id, shape: kind === 0 ? "sphere" : kind === 1 ? "box" : "hull", radius: 0.32, size: [0.58, 0.58, 0.58], colorHex: kind === 0 ? 0x38bdf8 : kind === 1 ? 0xf59e0b : 0x34d399 });
    }
  },
  measure(ctx) {
    let inside = 0;
    for (let i = 0; i < 60; i++) {
      const b = ctx.world.getBodyById(10 + i);
      if (b && b.y > 0.5) inside++;
    }
    return { containedShapes: inside };
  },
  checkInvariants(ctx, step, m) {
    return [
      checkAllBodiesFinite(ctx.world, step),
      {
        id: "drum-containment",
        label: "Shapes stay contained inside rotating tumbler (>= 54 / 60)",
        passed: (m.containedShapes ?? 0) >= 54,
        step,
        observed: m.containedShapes ?? 0,
        expected: ">= 54 / 60",
      },
    ];
  },
};

export const massRatioBridgeChainScenario: ScenarioDefinition = {
  id: "mass-ratio-bridge-chain",
  revision: 1,
  title: "High Mass-Ratio Chain & Wrecking Weight (20:1)",
  summary:
    "8-link light BallSocketJoint chain supporting a 20:1 heavy terminal steel weight under pendulum swing.",
  category: "stress",
  tags: ["stress", "mass-ratio", "chain", "ball-socket"],
  learningObjective:
    "Verify high mass-ratio joint chain stability without excessive elongation or numerical explosion.",
  requiredCapabilities: ["rigid-body-3d", "joints-ball-socket"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "weightMass", label: "End weight mass", type: "number", unit: "kg", default: 20, min: 5, max: 50, step: 5 },
  ],
  presets: [
    { id: "reference", label: "Reference (20:1 Mass Ratio)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { weightMass: 20 }, isReference: true },
    { id: "extreme-40", label: "Extreme 40:1 Mass Ratio", seed: 1, dt: 1 / 60, targetSteps: 180, params: { weightMass: 40 }, isReference: false },
  ],
  camera: { id: "front", label: "Front", projection: "perspective", position: [0, 5.5, 14], target: [2, 4.5, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Joints & Solver Iterations", href: "docs/?doc=joints" }],
  relatedTests: ["cpp/tests/phase_c_joints_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setVelocityIterations(20);
    world.setPositionIterations(8);
    world.setVelocitySubSteps(2);

    const anchor = world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.SPHERE, x: 0, y: 8.5, z: 0, radius: 0.25, categoryBits: 0x0001, maskBits: 0x0001 });
    ctx.registerVisual({ bodyId: 1, shape: "sphere", radius: 0.25, colorHex: 0x64748b });

    let prev = anchor;
    const links = 6;
    const seg = 0.72;
    const tilt = Math.PI / 4; // 45-degree release angle
    const dx = Math.sin(tilt);
    const dy = -Math.cos(tilt);
    const qLink = quatFromAxisAngle(0, 0, 1, -(Math.PI / 2 - tilt));
    for (let i = 0; i < links; i++) {
      const id = 10 + i;
      const cx = (i + 0.5) * seg * dx;
      const cy = 8.5 + (i + 0.5) * seg * dy;
      const b = world.createBody({ id, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.BOX, x: cx, y: cy, z: 0, qx: qLink[0], qy: qLink[1], qz: qLink[2], qw: qLink[3], width: seg * 0.85, height: 0.22, depth: 0.22, mass: 1.0, angularDamping: 0.25, canSleep: false, categoryBits: 0x0002, maskBits: 0x0001 });
      ctx.registerVisual({ bodyId: id, shape: "box", size: [seg * 0.85, 0.22, 0.22], colorHex: 0x38bdf8 });
      world.createBallSocketJoint(prev, b, { worldAnchor: { x: i * seg * dx, y: 8.5 + i * seg * dy, z: 0 } });
      prev = b;
    }

    const endDist = links * seg + 0.55;
    const weight = world.createBody({ id: 50, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.SPHERE, x: endDist * dx, y: 8.5 + endDist * dy, z: 0, radius: 0.65, mass: Number(params.weightMass ?? 20), canSleep: false, categoryBits: 0x0002, maskBits: 0x0001 });
    ctx.registerVisual({ bodyId: 50, shape: "sphere", radius: 0.65, colorHex: 0xf43f5e });
    world.createBallSocketJoint(prev, weight, { worldAnchor: { x: links * seg * dx, y: 8.5 + links * seg * dy, z: 0 } });
    ctx.setMeta("chainLen", endDist);
  },
  measure(ctx) {
    const w = ctx.world.getBodyById(50);
    const len = ctx.getMeta<number>("chainLen") ?? 6.31;
    const dist = w ? Math.hypot(w.x, w.y - 8.5, w.z) : 0;
    return { endWeightY: w?.y ?? 0, chainSpanM: dist, stretchM: Math.max(0, dist - len) };
  },
  checkInvariants(ctx, step, m) {
    return [
      checkAllBodiesFinite(ctx.world, step),
      {
        id: "chain-intact",
        label: "Heavy end weight stays bounded by chain length (stretch < 0.75 m)",
        passed: (m.stretchM ?? 99) < 0.75,
        step,
        observed: m.stretchM ?? 99,
        expected: "< 0.75 m",
        unit: "m",
      },
    ];
  },
};

export const STRESS_EXTRA_SCENARIOS: ScenarioDefinition[] = [
  denseSphereHopperScenario,
  tallJengaTower12Scenario,
  springClothCurtainScenario,
  dominoGridAvalancheScenario,
  ragdollCascadeStairsScenario,
  sleepingCity200Scenario,
  mixedConvexTumblerScenario,
  massRatioBridgeChainScenario,
];
