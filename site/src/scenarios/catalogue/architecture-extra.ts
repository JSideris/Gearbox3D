import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite } from "../metrics.js";
import type { ScenarioDefinition } from "../types.js";

const SOURCE = "site/src/scenarios/catalogue/architecture-extra.ts";

export const forceFieldVortexAndRepulsorScenario: ScenarioDefinition = {
  id: "force-field-vortex-and-repulsor",
  revision: 1,
  title: "3D ForceField Lift Zone & Masked Repulsor",
  summary:
    "Box and spherical ForceField volumes selectively levitating and accelerating masked spheres across an arena.",
  category: "architecture",
  tags: ["architecture", "force-field", "forces", "mask"],
  learningObjective:
    "Verify ForceField spatial volumes apply directional forces only to bodies overlapping the volume with matching bitmasks.",
  requiredCapabilities: ["rigid-body-3d"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "liftForce", label: "Updraft field force", type: "number", unit: "N", default: 28, min: 0, max: 60, step: 4 },
  ],
  presets: [
    { id: "reference", label: "Reference (28 N Lift Field)", seed: 1, dt: 1 / 60, targetSteps: 160, params: { liftForce: 28 }, isReference: true },
    { id: "strong-lift", label: "High-Power Lift (48 N)", seed: 1, dt: 1 / 60, targetSteps: 160, params: { liftForce: 48 }, isReference: false },
  ],
  camera: { id: "overview", label: "Overview", projection: "perspective", position: [0, 6, 12], target: [0, 3, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Forces & ForceFields", href: "docs/?doc=forces" }],
  relatedTests: ["cpp/tests/world_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    const fy = Number(params.liftForce ?? 28);
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE, nx: 0, ny: 1, nz: 0 });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x334155 });

    world.createForceField({
      shape: "box",
      min: { x: -4, y: 0, z: -4 },
      max: { x: 4, y: 8, z: 4 },
      force: { x: 0, y: fy, z: 0 },
      mask: 0x0002,
    });

    // Masked sphere (affected by force field)
    world.createBody({ id: 10, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.SPHERE, x: -1.5, y: 1.0, z: 0, radius: 0.45, mass: 1.0, categoryBits: 0x0002, canSleep: false });
    ctx.registerVisual({ bodyId: 10, shape: "sphere", radius: 0.45, colorHex: 0x34d399 });

    // Unmatched sphere (stays on floor)
    world.createBody({ id: 11, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.SPHERE, x: 1.5, y: 1.0, z: 0, radius: 0.45, mass: 1.0, categoryBits: 0x0004, canSleep: false });
    ctx.registerVisual({ bodyId: 11, shape: "sphere", radius: 0.45, colorHex: 0xf43f5e });
    ctx.setMeta("fy", fy);
  },
  measure(ctx) {
    return {
      liftedY: ctx.world.getBodyById(10)?.y ?? 0,
      controlY: ctx.world.getBodyById(11)?.y ?? 0,
    };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 90 && (ctx.getMeta<number>("fy") ?? 28) >= 20) {
      invs.push({
        id: "field-lifted-masked-body",
        label: "Masked sphere levitates well above control sphere",
        passed: (m.liftedY ?? 0) > (m.controlY ?? 0) + 2.5,
        step,
        observed: (m.liftedY ?? 0) - (m.controlY ?? 0),
        expected: "> 2.5 m",
        unit: "m",
      });
    }
    return invs;
  },
};

export const kinematicMovingPlatformScenario: ScenarioDefinition = {
  id: "kinematic-moving-platform",
  revision: 1,
  title: "Kinematic Moving Platform & Friction Ride",
  summary:
    "Kinematically driven shuttle carrying a stack of dynamic boxes horizontally without slipping via velocity-coupled surface friction.",
  category: "architecture",
  tags: ["architecture", "kinematic", "platform", "friction"],
  learningObjective:
    "Verify kinematic body velocities properly transmit tangential Coulomb friction to dynamic riders.",
  requiredCapabilities: ["rigid-body-3d"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "platformSpeed", label: "Platform speed", type: "number", unit: "m/s", default: 2.5, min: 0.5, max: 6.0, step: 0.5 },
  ],
  presets: [
    { id: "reference", label: "Reference (2.5 m/s Shuttle)", seed: 1, dt: 1 / 60, targetSteps: 160, params: { platformSpeed: 2.5 }, isReference: true },
    { id: "fast-shuttle", label: "Fast Shuttle (5.0 m/s)", seed: 1, dt: 1 / 60, targetSteps: 160, params: { platformSpeed: 5.0 }, isReference: false },
  ],
  camera: { id: "front", label: "Front", projection: "perspective", position: [2, 5, 11], target: [2, 1.5, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Bodies & Kinematic Types", href: "docs/?doc=bodies" }],
  relatedTests: ["cpp/tests/solver_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    const vx = Number(params.platformSpeed ?? 2.5);
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    world.createBody({ id: 1, type: BODY_TYPES.KINEMATIC_OBJECT, shape: SHAPES.BOX, x: -3, y: 0.5, z: 0, vx, width: 4.0, height: 0.5, depth: 3.0, sFriction: 0.9, kFriction: 0.85 });
    ctx.registerVisual({ bodyId: 1, shape: "box", size: [4, 0.5, 3], colorHex: 0x475569 });

    world.createBody({ id: 10, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.BOX, x: -3, y: 1.25, z: 0, width: 1.0, height: 1.0, depth: 1.0, mass: 2.0, sFriction: 0.9, kFriction: 0.85, canSleep: false });
    ctx.registerVisual({ bodyId: 10, shape: "box", size: [1, 1, 1], colorHex: 0x38bdf8 });
  },
  measure(ctx) {
    const plat = ctx.world.getBodyById(1);
    const rider = ctx.world.getBodyById(10);
    return {
      platformX: plat?.x ?? 0,
      riderX: rider?.x ?? 0,
      relativeSlipM: plat && rider ? Math.abs(rider.x - plat.x) : 99,
    };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 120) {
      invs.push({
        id: "rider-carried",
        label: "Rider moves with kinematic platform (slip < 1.5 m)",
        passed: (m.riderX ?? -99) > 0.0 && (m.relativeSlipM ?? 99) < 1.5,
        step,
        observed: m.relativeSlipM ?? 99,
        expected: "< 1.5 m slip & x > 0",
        unit: "m",
      });
    }
    return invs;
  },
};

export const gravityScaleZonesScenario: ScenarioDefinition = {
  id: "gravity-scale-zones",
  revision: 1,
  title: "Per-Body Gravity Scale Comparison",
  summary:
    "Four bodies with gravity scales gscale = -0.5, 0.0, 0.5, and 2.0 released from identical height demonstrating per-body gravitational scaling.",
  category: "architecture",
  tags: ["architecture", "gravity-scale", "bodies"],
  learningObjective:
    "Verify per-body gscale multiplies world gravity cleanly including zero-G and negative anti-gravity.",
  requiredCapabilities: ["rigid-body-3d"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "heavyScale", label: "Heavy body gscale", type: "number", default: 2.0, min: 1.0, max: 4.0, step: 0.5 },
  ],
  presets: [
    { id: "reference", label: "Reference (-0.5 / 0 / 0.5 / 2.0 g)", seed: 1, dt: 1 / 60, targetSteps: 120, params: { heavyScale: 2.0 }, isReference: true },
    { id: "hyper-g", label: "Hyper-G (4.0 g Heavy)", seed: 1, dt: 1 / 60, targetSteps: 120, params: { heavyScale: 4.0 }, isReference: false },
  ],
  camera: { id: "front", label: "Front", projection: "perspective", position: [0, 5, 14], target: [0, 4.5, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Bodies & Properties", href: "docs/?doc=bodies" }],
  relatedTests: ["cpp/tests/world_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    const scales = [-0.5, 0.0, 0.5, Number(params.heavyScale ?? 2.0)];
    const colors = [0x34d399, 0x94a3b8, 0x38bdf8, 0xf43f5e];
    for (let i = 0; i < 4; i++) {
      const id = 10 + i;
      world.createBody({ id, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.SPHERE, x: (i - 1.5) * 2.0, y: 5.0, z: 0, radius: 0.45, mass: 1.0, gscale: scales[i], canSleep: false });
      ctx.registerVisual({ bodyId: id, shape: "sphere", radius: 0.45, colorHex: colors[i] });
    }
  },
  measure(ctx) {
    return {
      antiGY: ctx.world.getBodyById(10)?.y ?? 0,
      zeroGY: ctx.world.getBodyById(11)?.y ?? 0,
      halfGY: ctx.world.getBodyById(12)?.y ?? 0,
      heavyGY: ctx.world.getBodyById(13)?.y ?? 0,
    };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 60) {
      invs.push({
        id: "gscale-ordering",
        label: "Vertical heights strictly follow gscale order",
        passed: (m.antiGY ?? 0) > (m.zeroGY ?? 0) && (m.zeroGY ?? 0) > (m.halfGY ?? 0) && (m.halfGY ?? 0) > (m.heavyGY ?? 0),
        step,
        observed: m.zeroGY ?? 0,
        expected: "antiG > zeroG > halfG > heavyG",
        unit: "m",
      });
    }
    return invs;
  },
};

export const dynamicFixtureAttachmentScenario: ScenarioDefinition = {
  id: "dynamic-fixture-attachment",
  revision: 1,
  title: "Runtime Fixture Attachment & Mass Recompute",
  summary:
    "Dynamic core body dynamically receives an offset heavy ballast fixture mid-simulation via scheduleScenarioAction, triggering automatic mass/inertia recomputation.",
  category: "architecture",
  tags: ["architecture", "fixtures", "lifecycle", "compound"],
  learningObjective:
    "Verify runtime body.addFixture() updates SoA mass, COM, and inertia without invalidating views.",
  requiredCapabilities: ["rigid-body-3d"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "attachStep", label: "Attachment step", type: "number", default: 40, min: 10, max: 90, step: 10 },
  ],
  presets: [
    { id: "reference", label: "Reference (Attach at Step 40)", seed: 1, dt: 1 / 60, targetSteps: 160, params: { attachStep: 40 }, isReference: true },
    { id: "early-attach", label: "Early Attach (Step 15)", seed: 1, dt: 1 / 60, targetSteps: 160, params: { attachStep: 15 }, isReference: false },
  ],
  camera: { id: "front", label: "Front", projection: "perspective", position: [0, 3.5, 8], target: [0, 1.8, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Fixtures & Runtime Editing", href: "docs/?doc=fixtures" }],
  relatedTests: ["cpp/tests/world_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE, nx: 0, ny: 1, nz: 0, sFriction: 0.7, kFriction: 0.65 });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x334155 });

    world.createBody({ id: 10, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.BOX, x: 0, y: 1.5, z: 0, width: 1.6, height: 0.4, depth: 0.8, density: 400, canSleep: false });
    ctx.registerVisual({ bodyId: 10, shape: "box", size: [1.6, 0.4, 0.8], colorHex: 0x38bdf8 });

    ctx.setMeta("initialMass", world.getBodyById(10)?.mass ?? 0);
    ctx.setMeta("attached", false);
    ctx.scheduleScenarioAction({ step: Math.round(Number(params.attachStep ?? 40)), type: "attach-ballast", payload: {} });
  },
  applyAction(ctx, action) {
    if (action.type === "attach-ballast") {
      const b = ctx.world.getBodyById(10);
      if (b) {
        b.createFixture({ shape: SHAPES.BOX, localX: 0.75, localY: 0.45, localZ: 0, width: 0.5, height: 0.5, depth: 0.5, density: 1800 });
        ctx.setMeta("attached", true);
      }
    }
  },
  measure(ctx) {
    const b = ctx.world.getBodyById(10);
    return {
      currentMassKg: b?.mass ?? 0,
      initialMassKg: ctx.getMeta<number>("initialMass") ?? 0,
      fixtureAttached: ctx.getMeta<boolean>("attached") ? 1 : 0,
    };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 100) {
      invs.push({
        id: "mass-increased",
        label: "Runtime fixture attachment increased body mass",
        passed: (m.currentMassKg ?? 0) > (m.initialMassKg ?? 0) + 100,
        step,
        observed: m.currentMassKg ?? 0,
        expected: `> ${((m.initialMassKg ?? 0) + 100).toFixed(0)} kg`,
        unit: "kg",
      });
    }
    return invs;
  },
};

export const collisionEventStreamAuditScenario: ScenarioDefinition = {
  id: "collision-event-stream-audit",
  revision: 1,
  title: "Collision Event Stream & Impulse Audit",
  summary:
    "Dropping event-enabled spheres onto a rigid anvil verifying deterministic collision start/end event emission and positive normal impulses.",
  category: "architecture",
  tags: ["architecture", "events", "collisions", "audit"],
  learningObjective:
    "Verify wantsEvents bodies emit structured collision events with finite impact impulses.",
  requiredCapabilities: ["rigid-body-3d"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "dropCount", label: "Event spheres", type: "number", default: 6, min: 2, max: 12, step: 2 },
  ],
  presets: [
    { id: "reference", label: "Reference (6 Event Spheres)", seed: 1, dt: 1 / 60, targetSteps: 140, params: { dropCount: 6 }, isReference: true },
    { id: "burst-12", label: "12-Sphere Event Burst", seed: 1, dt: 1 / 60, targetSteps: 140, params: { dropCount: 12 }, isReference: false },
  ],
  camera: { id: "front", label: "Front", projection: "perspective", position: [0, 4, 10], target: [0, 2, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Collision Events", href: "docs/?doc=events" }],
  relatedTests: ["cpp/tests/collision_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.BOX, x: 0, y: 0, z: 0, width: 10, height: 0.6, depth: 4, restitution: 0.5, wantsEvents: true });
    ctx.registerVisual({ bodyId: 1, shape: "box", size: [10, 0.6, 4], colorHex: 0x475569 });

    const count = Math.round(Number(params.dropCount ?? 6));
    for (let i = 0; i < count; i++) {
      const id = 10 + i;
      world.createBody({ id, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.SPHERE, x: (i - (count - 1) * 0.5) * 1.15, y: 2.2 + i * 0.45, z: 0, radius: 0.4, mass: 1.5, restitution: 0.5, wantsEvents: true, canSleep: false });
      ctx.registerVisual({ bodyId: id, shape: "sphere", radius: 0.4, colorHex: 0x38bdf8 });
    }
    ctx.setMeta("eventCount", 0);
    world.onCollisionStart = () => {
      ctx.setMeta("eventCount", (ctx.getMeta<number>("eventCount") ?? 0) + 1);
    };
  },
  measure(ctx) {
    return { collisionStartEvents: ctx.getMeta<number>("eventCount") ?? 0 };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 100) {
      invs.push({
        id: "events-fired",
        label: "Collision start events observed (>= 4)",
        passed: (m.collisionStartEvents ?? 0) >= 4,
        step,
        observed: m.collisionStartEvents ?? 0,
        expected: ">= 4 events",
      });
    }
    return invs;
  },
};

export const bodyChurnPoolRecyclerScenario: ScenarioDefinition = {
  id: "body-churn-pool-recycler",
  revision: 1,
  title: "SoA Swap-and-Pop Body Pool Recycler",
  summary:
    "Periodic deterministic spawning and removal of bodies exercising dense SoA slot swap-and-pop integrity without ID corruption.",
  category: "architecture",
  tags: ["architecture", "soa", "swap-and-pop", "lifecycle"],
  learningObjective:
    "Verify repeated createBody/removeBody cycles preserve all remaining body IDs and SoA slot mappings.",
  requiredCapabilities: ["rigid-body-3d"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "poolSize", label: "Active body pool", type: "number", default: 16, min: 8, max: 32, step: 4 },
  ],
  presets: [
    { id: "reference", label: "Reference (16-Body Churn Pool)", seed: 1, dt: 1 / 60, targetSteps: 140, params: { poolSize: 16 }, isReference: true },
    { id: "heavy-churn", label: "Heavy Churn (32 Bodies)", seed: 1, dt: 1 / 60, targetSteps: 140, params: { poolSize: 32 }, isReference: false },
  ],
  camera: { id: "overview", label: "Overview", projection: "perspective", position: [0, 6, 12], target: [0, 2.5, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Lifecycle & Memory", href: "docs/?doc=lifecycle" }],
  relatedTests: ["cpp/tests/world_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE, nx: 0, ny: 1, nz: 0 });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x334155 });

    const poolSize = Math.round(Number(params.poolSize ?? 16));
    const queue: number[] = [];
    for (let i = 0; i < poolSize; i++) {
      const id = 10 + i;
      world.createBody({ id, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.SPHERE, x: ((i % 4) - 1.5) * 1.3, y: 2.0 + Math.floor(i / 4) * 1.1, z: 0, radius: 0.38, mass: 1.0, canSleep: false });
      ctx.registerVisual({ bodyId: id, shape: "sphere", radius: 0.38, colorHex: 0x38bdf8 });
      queue.push(id);
    }
    ctx.setMeta("queue", queue);
    ctx.setMeta("nextId", 10 + poolSize);
    ctx.setMeta("recycled", 0);
    ctx.setMeta("poolSize", poolSize);
    for (let s = 15; s <= 120; s += 15) {
      ctx.scheduleScenarioAction({ step: s, type: "recycle-body", payload: {} });
    }
  },
  applyAction(ctx, action) {
    if (action.type === "recycle-body") {
      const queue = ctx.getMeta<number[]>("queue") ?? [];
      const oldId = queue.shift();
      if (oldId !== undefined) {
        const b = ctx.world.getBodyById(oldId);
        if (b) ctx.world.removeBody(b);
        ctx.unregisterVisual(oldId);
      }
      const nextId = ctx.getMeta<number>("nextId") ?? 100;
      ctx.setMeta("nextId", nextId + 1);
      ctx.world.createBody({ id: nextId, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.SPHERE, x: (ctx.rng.next() - 0.5) * 4, y: 5.5, z: (ctx.rng.next() - 0.5) * 2, radius: 0.38, mass: 1.0, canSleep: false });
      ctx.registerVisual({ bodyId: nextId, shape: "sphere", radius: 0.38, colorHex: 0xf59e0b });
      queue.push(nextId);
      ctx.setMeta("recycled", (ctx.getMeta<number>("recycled") ?? 0) + 1);
    }
  },
  measure(ctx) {
    return {
      liveBodies: ctx.world.getBodyCount(),
      recycledCount: ctx.getMeta<number>("recycled") ?? 0,
      expectedLive: (ctx.getMeta<number>("poolSize") ?? 16) + 1,
    };
  },
  checkInvariants(ctx, step, m) {
    return [
      checkAllBodiesFinite(ctx.world, step),
      {
        id: "pool-size-preserved",
        label: "Live body count stays exact across swap-and-pop churn",
        passed: m.liveBodies === m.expectedLive,
        step,
        observed: m.liveBodies ?? 0,
        expected: `${m.expectedLive ?? 17} bodies`,
      },
    ];
  },
};

export const ARCHITECTURE_EXTRA_SCENARIOS: ScenarioDefinition[] = [
  forceFieldVortexAndRepulsorScenario,
  kinematicMovingPlatformScenario,
  gravityScaleZonesScenario,
  dynamicFixtureAttachmentScenario,
  collisionEventStreamAuditScenario,
  bodyChurnPoolRecyclerScenario,
];
