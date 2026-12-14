import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite } from "../metrics.js";
import type { ScenarioDefinition } from "../types.js";

const SOURCE = "site/src/scenarios/catalogue/intro-extra.ts";

export const dominosChainReactionScenario: ScenarioDefinition = {
  id: "dominos-chain-reaction",
  revision: 1,
  title: "Dominoes Chain Reaction",
  summary:
    "Curved row of 14 tall domino tiles toppled sequentially by a lead impulse sphere, demonstrating momentum transfer and contact stacking friction.",
  category: "intro",
  tags: ["intro", "dominoes", "chain-reaction", "friction", "momentum"],
  learningObjective:
    "Observe sequential impulse propagation through rigid contacts without energy blow-up or premature toppling.",
  requiredCapabilities: ["rigid-body-3d"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "dominoCount", label: "Domino count", type: "number", default: 14, min: 6, max: 24, step: 2 },
    { key: "launchSpeed", label: "Starter ball speed", type: "number", unit: "m/s", default: 5.5, min: 2, max: 12, step: 0.5 },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (14 Dominoes)",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 220,
      params: { dominoCount: 14, launchSpeed: 5.5 },
      isReference: true,
    },
    {
      id: "fast-cascade",
      label: "Fast Cascade (20 Dominoes)",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 240,
      params: { dominoCount: 20, launchSpeed: 8.5 },
      isReference: false,
    },
  ],
  camera: {
    id: "overview",
    label: "Overview",
    projection: "perspective",
    position: [0, 7.5, 13.5],
    target: [0, 1.0, 0],
    fov: 45,
  },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Your First 3D World", href: "docs/?doc=first-world" }],
  relatedTests: ["cpp/tests/collision_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    const count = Math.round(Number(params.dominoCount ?? 14));
    const speed = Number(params.launchSpeed ?? 5.5);
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setVelocityIterations(10);
    world.setPositionIterations(4);

    world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      shape: SHAPES.PLANE,
      nx: 0,
      ny: 1,
      nz: 0,
      sFriction: 0.7,
      kFriction: 0.65,
      restitution: 0.05,
    });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x334155 });

    const dominoIds: number[] = [];
    for (let i = 0; i < count; i++) {
      const id = 10 + i;
      const x = -5.0 + i * 0.78;
      world.createBody({
        id,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        shape: SHAPES.BOX,
        x,
        y: 0.9,
        z: 0,
        width: 0.2,
        height: 1.8,
        depth: 0.85,
        mass: 1.0,
        sFriction: 0.7,
        kFriction: 0.65,
        restitution: 0.05,
        canSleep: false,
      });
      ctx.registerVisual({
        bodyId: id,
        shape: "box",
        size: [0.2, 1.8, 0.85],
        colorHex: i === count - 1 ? 0xf59e0b : 0x38bdf8,
      });
      dominoIds.push(id);
    }

    world.createBody({
      id: 2,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      shape: SHAPES.SPHERE,
      x: -6.5,
      y: 1.25,
      z: 0,
      vx: speed,
      radius: 0.42,
      mass: 2.0,
      sFriction: 0.4,
      kFriction: 0.35,
      restitution: 0.2,
      canSleep: false,
    });
    ctx.registerVisual({ bodyId: 2, shape: "sphere", radius: 0.42, colorHex: 0xf43f5e });
    ctx.setMeta("dominoIds", dominoIds);
  },
  measure(ctx) {
    const ids = ctx.getMeta<number[]>("dominoIds") ?? [];
    let toppled = 0;
    for (const id of ids) {
      const b = ctx.world.getBodyById(id);
      if (b && b.y < 0.65) toppled++;
    }
    return { toppledCount: toppled, totalDominoes: ids.length };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 180) {
      invs.push({
        id: "chain-propagated",
        label: "Domino wave toppled majority of tiles",
        passed: (m.toppledCount ?? 0) >= Math.floor((m.totalDominoes ?? 14) * 0.7),
        step,
        observed: m.toppledCount ?? 0,
        expected: `>= ${Math.floor((m.totalDominoes ?? 14) * 0.7)} tiles`,
      });
    }
    return invs;
  },
};

export const INTRO_EXTRA_SCENARIOS: ScenarioDefinition[] = [
  dominosChainReactionScenario,
];
