import { BODY_TYPES, SHAPES } from "../../../typescript/src/constants.js";
import {
  checkAllBodiesFinite,
  computeMechanicalEnergy,
  eulerXYZToQuat,
} from "./metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
  StepInputAction,
} from "./types.js";

function setupContainmentVolume(ctx: ScenarioContext): void {
  const { world } = ctx;
  world.createBody({
    id: 1,
    type: BODY_TYPES.FIXED_OBJECT,
    shape: SHAPES.PLANE,
    nx: 0,
    ny: 1,
    nz: 0,
    restitution: 0.8,
  });
  ctx.registerVisual({
    bodyId: 1,
    shape: "plane",
    hiddenInShowcase: true,
  });

  // Invisible six-sided containment volume matching the original Home playground.
  const walls: Array<["x" | "y" | "z", number]> = [
    ["x", 1],
    ["x", -1],
    ["z", 1],
    ["z", -1],
    ["y", -1],
  ];
  let wallId = 100;
  for (const [axis, sign] of walls) {
    const id = wallId++;
    const x = axis === "x" ? -sign * 2.95 : 0;
    const y = axis === "y" ? 6.95 : 3;
    const z = axis === "z" ? -sign * 2.95 : 0;
    const width = axis === "x" ? 0.3 : 8;
    const height = axis === "y" ? 0.3 : 8;
    const depth = axis === "z" ? 0.3 : 8;
    world.createBody({
      id,
      type: BODY_TYPES.FIXED_OBJECT,
      shape: SHAPES.BOX,
      x,
      y,
      z,
      width,
      height,
      depth,
      restitution: 0.5,
    });
    ctx.registerVisual({
      bodyId: id,
      shape: "box",
      size: [width, height, depth],
      hiddenInShowcase: true,
    });
  }
}

function applyHomeAction(ctx: ScenarioContext, action: StepInputAction): void {
  if (action.type === "setGravity") {
    const enabled = Boolean(action.payload.enabled);
    const g = enabled ? -9.81 : 0;
    ctx.world.setGravity(0, g, 0);
    ctx.setMeta("gravityY", g);
  } else if (action.type === "impulse") {
    const bodyId = Number(action.payload.bodyId);
    const body = ctx.world.getBodyById(bodyId);
    if (body && body.type === BODY_TYPES.DYNAMIC_OBJECT) {
      body.vx += Number(action.payload.vx ?? 0);
      body.vy += Number(action.payload.vy ?? 0);
      body.vz += Number(action.payload.vz ?? 0);
    }
  }
}

function measureHomeScene(ctx: ScenarioContext): Record<string, number> {
  const { world } = ctx;
  const dynamicIds = ctx.getMeta<number[]>("dynamicIds") ?? [];
  const gravityY = ctx.getMeta<number>("gravityY") ?? 0;

  let maxBodySpeedMps = 0;
  let sleepingCount = 0;
  for (const id of dynamicIds) {
    const b = world.getBodyById(id);
    if (!b) continue;
    const s = Math.hypot(b.vx, b.vy, b.vz);
    if (s > maxBodySpeedMps) maxBodySpeedMps = s;
    if (b.isSleeping) sleepingCount++;
  }

  return {
    dynamicBodyCount: dynamicIds.length,
    bodyCount: world.getBodyCount(),
    sleepingCount,
    maxBodySpeedMps,
    totalEnergyJ: computeMechanicalEnergy(world, Math.abs(gravityY)),
  };
}

function checkHomeInvariants(
  ctx: ScenarioContext,
  step: number,
): InvariantResult[] {
  return [checkAllBodiesFinite(ctx.world, step)];
}

export const zeroGravityScenario: ScenarioDefinition = {
  id: "zero-gravity",
  revision: 1,
  title: "Zero gravity",
  summary:
    "27 floating cubes inside a contained 3D volume. Push a cube or toggle gravity to collapse the cluster.",
  category: "intro",
  tags: ["home", "zero-g", "boxes", "interactive"],
  learningObjective:
    "Explore rigid-body momentum, angular velocity, and 3D box-box collisions in zero gravity.",
  requiredCapabilities: ["rigid-body-3d"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "gravityEnabled",
      label: "Gravity enabled",
      type: "boolean",
      default: false,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Default (Zero-G Cluster)",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 180,
      params: { gravityEnabled: false },
      isReference: true,
    },
  ],

  camera: {
    id: "home-ortho",
    label: "Home Ortho",
    projection: "orthographic",
    position: [11.27, 11.88, 13.94],
    target: [0, 3, 0],
    orthoHeight: 7.6,
  },
  sourceFiles: ["site/src/scenarios/home-scenes.ts"],
  docLinks: [{ label: "Quickstart", href: "docs/?doc=first-world" }],
  relatedTests: ["site/smoke.cjs"],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const gravityEnabled = Boolean(params.gravityEnabled ?? false);
    const g = gravityEnabled ? -9.81 : 0;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, g, 0);
    setupContainmentVolume(ctx);

    const colors = [
      1, 2, 0, 2, 0, 1, 0, 1, 2, 2, 1, 2, 1, 0, 0, 1, 2, 0, 0, 2, 1, 2, 1, 2, 1,
      0, 2,
    ];
    const dynamicIds: number[] = [];
    for (let y = -1; y <= 1; y++) {
      for (let z = -1; z <= 1; z++) {
        for (let x = -1; x <= 1; x++) {
          const i = dynamicIds.length;
          const id = i + 2;
          const spread = [2, 6, 20, 24, 26].includes(i) ? 1.65 : 1.29;
          const body = world.createBody({
            id,
            x: x * spread,
            y: 3.25 + y * spread,
            z: z * spread,
            density: 1,
            shape: SHAPES.BOX,
            width: 1,
            height: 1,
            depth: 1,
            restitution: 0.18,
            sFriction: 0.7,
            kFriction: 0.6,
            canSleep: false,
          });
          if (spread > 1.5) {
            const [qx, qy, qz, qw] = eulerXYZToQuat(
              0.19 * x,
              0.22 * z,
              -0.2 * y,
            );
            body.setOrientation(qx, qy, qz, qw);
            body.wy = 0.12 * x;
            body.wx = 0.073 * z;
          }
          dynamicIds.push(id);
          ctx.registerVisual({
            bodyId: id,
            shape: "box",
            size: [1, 1, 1],
            colorIndex: colors[i],
            instanceGroup: `zg-box-c${colors[i]}`,
          });
        }
      }
    }

    ctx.setMeta("dynamicIds", dynamicIds);
    ctx.setMeta("gravityY", g);
  },

  applyAction: applyHomeAction,
  measure: measureHomeScene,
  checkInvariants: checkHomeInvariants,
};

export const boxTowerScenario: ScenarioDefinition = {
  id: "box-tower",
  revision: 1,
  title: "Box tower",
  summary:
    "36 stacked boxes (6×3×2) under gravity. Knock out a block and watch contacts redistribute weight.",
  category: "intro",
  tags: ["home", "stacking", "boxes", "interactive"],
  learningObjective:
    "Observe multi-column 3D box stacking and contact load redistribution under impulses.",
  requiredCapabilities: ["rigid-body-3d"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "gravityEnabled",
      label: "Gravity enabled",
      type: "boolean",
      default: true,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Default (6×3×2 Tower)",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 180,
      params: { gravityEnabled: true },
      isReference: true,
    },
  ],

  camera: {
    id: "home-ortho",
    label: "Home Ortho",
    projection: "orthographic",
    position: [11.27, 11.88, 13.94],
    target: [0, 3, 0],
    orthoHeight: 9.1,
  },
  sourceFiles: ["site/src/scenarios/home-scenes.ts"],
  docLinks: [{ label: "Quickstart", href: "docs/?doc=first-world" }],
  relatedTests: ["site/smoke.cjs"],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const gravityEnabled = Boolean(params.gravityEnabled ?? true);
    const g = gravityEnabled ? -9.81 : 0;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, g, 0);
    setupContainmentVolume(ctx);

    const size = 0.92;
    const dynamicIds: number[] = [];
    for (let y = 0; y < 6; y++) {
      for (let x = -1; x <= 1; x++) {
        for (let z = 0; z < 2; z++) {
          const id = dynamicIds.length + 2;
          const colorIndex = (x + y + z + 1) % 3;
          world.createBody({
            id,
            x: x * 0.94,
            y: 0.46 + y * 0.921,
            z: (z - 0.5) * 0.94,
            density: 1,
            shape: SHAPES.BOX,
            width: size,
            height: size,
            depth: size,
            restitution: 0.18,
            sFriction: 0.7,
            kFriction: 0.6,
            canSleep: false,
          });
          dynamicIds.push(id);
          ctx.registerVisual({
            bodyId: id,
            shape: "box",
            size: [size, size, size],
            colorIndex,
            instanceGroup: `tower-box-c${colorIndex}`,
          });
        }
      }
    }

    ctx.setMeta("dynamicIds", dynamicIds);
    ctx.setMeta("gravityY", g);
  },

  applyAction: applyHomeAction,
  measure: measureHomeScene,
  checkInvariants: checkHomeInvariants,
};

export const sphereDropScenario: ScenarioDefinition = {
  id: "sphere-drop",
  revision: 1,
  title: "Sphere drop",
  summary:
    "45 elastic spheres cascading inside a 3D containment volume as they bounce and dissipate energy.",
  category: "intro",
  tags: ["home", "spheres", "restitution", "interactive"],
  learningObjective:
    "Observe sphere-sphere and sphere-plane restitution in a dense multi-body cascade.",
  requiredCapabilities: ["rigid-body-3d"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "gravityEnabled",
      label: "Gravity enabled",
      type: "boolean",
      default: true,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Default (45 Spheres)",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 180,
      params: { gravityEnabled: true },
      isReference: true,
    },
  ],

  camera: {
    id: "home-ortho",
    label: "Home Ortho",
    projection: "orthographic",
    position: [11.27, 11.88, 13.94],
    target: [0, 3, 0],
    orthoHeight: 9.1,
  },
  sourceFiles: ["site/src/scenarios/home-scenes.ts"],
  docLinks: [{ label: "Quickstart", href: "docs/?doc=first-world" }],
  relatedTests: ["site/smoke.cjs"],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const gravityEnabled = Boolean(params.gravityEnabled ?? true);
    const g = gravityEnabled ? -9.81 : 0;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, g, 0);
    setupContainmentVolume(ctx);

    const size = 0.91;
    const radius = size / 2;
    const dynamicIds: number[] = [];
    for (let y = 0; y < 5; y++) {
      for (let x = -1; x <= 1; x++) {
        for (let z = -1; z <= 1; z++) {
          const i = dynamicIds.length;
          const id = i + 2;
          const colorIndex = i % 4 === 3 ? 0 : i % 3;
          world.createBody({
            id,
            x: x * 1.08 + 0.17 * Math.sin(y + z),
            y: 1.5 + y * 1.07 + 0.12 * x,
            z: z * 1.08 + 0.2 * Math.cos(x + y),
            density: 1,
            shape: SHAPES.SPHERE,
            radius,
            restitution: 0.78,
            sFriction: 0.7,
            kFriction: 0.6,
            canSleep: false,
          });
          dynamicIds.push(id);
          ctx.registerVisual({
            bodyId: id,
            shape: "sphere",
            radius,
            colorIndex,
            instanceGroup: `drop-sphere-c${colorIndex}`,
          });
        }
      }
    }

    ctx.setMeta("dynamicIds", dynamicIds);
    ctx.setMeta("gravityY", g);
  },

  applyAction: applyHomeAction,
  measure: measureHomeScene,
  checkInvariants: checkHomeInvariants,
};
