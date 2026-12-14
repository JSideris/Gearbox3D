import { BODY_TYPES, SHAPES } from "../../../typescript/src/constants.js";
import { checkAllBodiesFinite, computeMechanicalEnergy } from "./metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "./types.js";

const DEFAULT_PARAMS = {
  gravity: -9.81,
  restitution: 0.2,
  sFriction: 0.65,
  kFriction: 0.55,
  spawnPreset: "curated",
} as const;

export const interactiveSandboxScenario: ScenarioDefinition = {
  id: "interactive-sandbox",
  revision: 1,
  title: "Interactive Sandbox",
  summary:
    "Curated 3D playground with box, sphere, capsule, cylinder, compound L-shape, and a 3-box mini-stack ready for dragging, impulses, spawning, and live material edits.",
  category: "intro",
  tags: ["sandbox", "playground", "shapes", "compound", "interactive"],
  learningObjective:
    "Explore Gearbox3D's core primitive and compound shapes, constraint dragging, off-center impulses, and live body/world editing.",
  requiredCapabilities: ["rigid-body-3d"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "gravity",
      label: "Gravity Y",
      type: "number",
      unit: "m/s^2",
      default: DEFAULT_PARAMS.gravity,
      min: -25,
      max: 0,
      step: 0.1,
    },
    {
      key: "restitution",
      label: "Restitution",
      type: "number",
      default: DEFAULT_PARAMS.restitution,
      min: 0,
      max: 1,
      step: 0.05,
    },
    {
      key: "sFriction",
      label: "Static friction",
      type: "number",
      default: DEFAULT_PARAMS.sFriction,
      min: 0,
      max: 1.5,
      step: 0.05,
    },
    {
      key: "kFriction",
      label: "Kinetic friction",
      type: "number",
      default: DEFAULT_PARAMS.kFriction,
      min: 0,
      max: 1.5,
      step: 0.05,
    },
    {
      key: "spawnPreset",
      label: "Starter layout",
      type: "enum",
      default: DEFAULT_PARAMS.spawnPreset,
      options: [
        { value: "curated", label: "Curated shapes + mini-stack" },
        { value: "empty", label: "Empty floor" },
      ],
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (Curated Arena)",
      description:
        "Box, sphere, capsule, cylinder, compound L-shape, and 3-box stack on a flat arena floor.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 180,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "empty-floor",
      label: "Empty Floor",
      description: "Clean arena plane for spawning custom shapes from scratch.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 180,
      params: { ...DEFAULT_PARAMS, spawnPreset: "empty" },
      isReference: false,
    },
  ],

  camera: {
    id: "arena-quarter",
    label: "Arena 3/4",
    projection: "perspective",
    position: [7.5, 5.8, 9.8],
    target: [0, 1.4, -0.5],
    fov: 45,
  },
  cameraPresets: [
    {
      id: "arena-quarter",
      label: "Arena 3/4",
      projection: "perspective",
      position: [7.5, 5.8, 9.8],
      target: [0, 1.4, -0.5],
      fov: 45,
    },
    {
      id: "top-down",
      label: "Top Overview",
      projection: "perspective",
      position: [0, 12.5, 3.5],
      target: [0, 0.5, -0.5],
      fov: 45,
    },
  ],
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: false,
    jointAnchors: true,
    sleepingState: true,
    waterPlane: true,
  },
  sourceFiles: ["site/src/scenarios/interactive-sandbox.ts"],
  docLinks: [{ label: "Quickstart & API", href: "docs/?doc=first-world" }],
  relatedTests: ["site/tests/phase2-headless.test.mjs"],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const gravity = Number(params.gravity ?? -9.81);
    const restitution = Number(params.restitution ?? 0.2);
    const sFriction = Number(params.sFriction ?? 0.65);
    const kFriction = Number(params.kFriction ?? 0.55);
    const spawnPreset = String(params.spawnPreset ?? "curated");

    world.setTimeStep(ctx.dt);
    world.setGravity(0, gravity, 0);

    // Arena floor plane (id: 1)
    world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 0,
      y: 0,
      z: 0,
      shape: SHAPES.PLANE,
      nx: 0,
      ny: 1,
      nz: 0,
      restitution,
      sFriction,
      kFriction,
    });
    ctx.registerVisual({
      bodyId: 1,
      shape: "plane",
      hiddenInShowcase: true,
    });

    const starterIds: number[] = [];
    if (spawnPreset !== "empty") {
      // Unit box (id: 10)
      world.createBody({
        id: 10,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        x: -3.2,
        y: 0.52,
        z: 0.4,
        shape: SHAPES.BOX,
        width: 1.0,
        height: 1.0,
        depth: 1.0,
        density: 1.0,
        restitution,
        sFriction,
        kFriction,
      });
      ctx.registerVisual({
        bodyId: 10,
        shape: "box",
        size: [1, 1, 1],
        colorIndex: 0,
      });
      starterIds.push(10);

      // Sphere (id: 11)
      world.createBody({
        id: 11,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        x: -1.6,
        y: 0.55,
        z: 0.4,
        shape: SHAPES.SPHERE,
        radius: 0.5,
        density: 1.0,
        restitution,
        sFriction,
        kFriction,
      });
      ctx.registerVisual({
        bodyId: 11,
        shape: "sphere",
        radius: 0.5,
        colorIndex: 1,
      });
      starterIds.push(11);

      // Capsule (id: 12)
      world.createBody({
        id: 12,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        x: 0.0,
        y: 0.88,
        z: 0.6,
        shape: SHAPES.CAPSULE,
        radius: 0.35,
        halfHeight: 0.5,
        density: 1.0,
        restitution,
        sFriction,
        kFriction,
      });
      ctx.registerVisual({
        bodyId: 12,
        shape: "capsule",
        radius: 0.35,
        halfHeight: 0.5,
        colorIndex: 2,
      });
      starterIds.push(12);

      // Cylinder (id: 13)
      world.createBody({
        id: 13,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        x: 1.6,
        y: 0.58,
        z: 0.4,
        shape: SHAPES.CYLINDER,
        radius: 0.45,
        halfHeight: 0.55,
        density: 1.0,
        restitution,
        sFriction,
        kFriction,
      });
      ctx.registerVisual({
        bodyId: 13,
        shape: "cylinder",
        radius: 0.45,
        halfHeight: 0.55,
        colorIndex: 0,
      });
      starterIds.push(13);

      // Compound L-shape (id: 14)
      world.createBody({
        id: 14,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        x: 3.2,
        y: 0.72,
        z: 0.3,
        fixtures: [
          {
            shape: SHAPES.BOX,
            localX: 0,
            localY: 0,
            localZ: 0,
            width: 0.5,
            height: 1.4,
            depth: 0.5,
            density: 1.0,
            restitution,
            sFriction,
            kFriction,
          },
          {
            shape: SHAPES.BOX,
            localX: 0.45,
            localY: -0.5,
            localZ: 0,
            width: 1.1,
            height: 0.4,
            depth: 0.5,
            density: 1.0,
            restitution,
            sFriction,
            kFriction,
          },
        ],
      });
      ctx.registerVisual({
        bodyId: 14,
        shape: "compound",
        colorIndex: 1,
      });
      starterIds.push(14);

      // 3-box mini-stack (ids: 20..22)
      for (let i = 0; i < 3; i++) {
        const id = 20 + i;
        world.createBody({
          id,
          type: BODY_TYPES.DYNAMIC_OBJECT,
          x: 0,
          y: 0.5 + i,
          z: -2.2,
          shape: SHAPES.BOX,
          width: 1.0,
          height: 1.0,
          depth: 1.0,
          density: 1.0,
          restitution: 0.0,
          sFriction,
          kFriction,
        });
        ctx.registerVisual({
          bodyId: id,
          shape: "box",
          size: [1, 1, 1],
          colorIndex: i % 3,
        });
        starterIds.push(id);
      }
    }

    ctx.setMeta("starterIds", starterIds);
    ctx.setMeta("gravityY", gravity);
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const { world } = ctx;
    const gravityY = ctx.getMeta<number>("gravityY") ?? -9.81;
    let dynamicBodyCount = 0;
    let maxBodySpeedMps = 0;
    let sleepingCount = 0;

    world.iterateBodies((b) => {
      if (b.type === BODY_TYPES.DYNAMIC_OBJECT) {
        dynamicBodyCount++;
        const speed = Math.hypot(b.vx, b.vy, b.vz);
        if (speed > maxBodySpeedMps) maxBodySpeedMps = speed;
      }
      if (b.isSleeping) sleepingCount++;
    });

    return {
      dynamicBodyCount,
      bodyCount: world.getBodyCount(),
      maxBodySpeedMps,
      totalEnergyJ: computeMechanicalEnergy(world, Math.abs(gravityY)),
      sleepingCount,
    };
  },

  checkInvariants(ctx: ScenarioContext, step: number): InvariantResult[] {
    const results: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];

    let outOfBoundsCount = 0;
    let worstBodyId: number | undefined;
    ctx.world.iterateBodies((b) => {
      if (b.type !== BODY_TYPES.DYNAMIC_OBJECT) return;
      if (Math.abs(b.x) >= 20 || Math.abs(b.z) >= 20 || b.y <= -1) {
        outOfBoundsCount++;
        if (worstBodyId === undefined) worstBodyId = b.id;
      }
    });

    results.push({
      id: "arena-bounds",
      label: "All dynamic bodies inside arena bounds",
      passed: outOfBoundsCount === 0,
      step,
      observed: outOfBoundsCount,
      expected: "|x|,|z| < 20 m and y > -1 m",
      bodyId: worstBodyId,
    });

    return results;
  },
};
