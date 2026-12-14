import { BODY_TYPES, SHAPES } from "../../../typescript/src/constants.js";
import { checkAllBodiesFinite, computeMechanicalEnergy } from "./metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
  StepInputAction,
} from "./types.js";

const DEFAULT_PARAMS = {
  boxCount: 7,
  massRatio: 1.0,
  perturbation: 0.0,
  gravity: -9.81,
  velocityIterations: 10,
  positionIterations: 4,
  sFriction: 0.7,
  kFriction: 0.6,
  restitution: 0.0,
  canSleep: false,
} as const;

export const sevenBoxStackScenario: ScenarioDefinition = {
  id: "seven-box-stack",
  revision: 1,
  title: "Seven-Box Stack",
  summary:
    "Canonical tall-stack stability benchmark matching C++ SevenBoxTallStackRemainsStable: 7 unit boxes stacked on a plane over 300 fixed steps.",
  category: "contact",
  tags: ["stacking", "contacts", "friction", "stability", "canonical"],
  learningObjective:
    "Verify sequential-impulse contact stability, friction distribution, and zero lateral drift in a tall vertical rigid-body stack.",
  requiredCapabilities: ["rigid-body-3d"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "boxCount",
      label: "Box count",
      type: "number",
      unit: "count",
      default: DEFAULT_PARAMS.boxCount,
      min: 2,
      max: 16,
      step: 1,
    },
    {
      key: "massRatio",
      label: "Top/base mass ratio",
      type: "number",
      unit: "ratio",
      default: DEFAULT_PARAMS.massRatio,
      min: 0.25,
      max: 10,
      step: 0.25,
    },
    {
      key: "perturbation",
      label: "Initial horizontal jitter",
      type: "number",
      unit: "m",
      default: DEFAULT_PARAMS.perturbation,
      min: 0,
      max: 0.2,
      step: 0.005,
    },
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
      key: "velocityIterations",
      label: "Velocity iterations",
      type: "number",
      unit: "count",
      default: DEFAULT_PARAMS.velocityIterations,
      min: 1,
      max: 30,
      step: 1,
    },
    {
      key: "positionIterations",
      label: "Position iterations",
      type: "number",
      unit: "count",
      default: DEFAULT_PARAMS.positionIterations,
      min: 0,
      max: 20,
      step: 1,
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
      key: "restitution",
      label: "Restitution",
      type: "number",
      default: DEFAULT_PARAMS.restitution,
      min: 0,
      max: 1,
      step: 0.05,
    },
    {
      key: "canSleep",
      label: "Allow sleeping",
      type: "boolean",
      default: DEFAULT_PARAMS.canSleep,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (C++ Test Match)",
      description:
        "Exact match for cpp/tests/phase_b_solver_krb_inertia_tests.cpp::SevenBoxTallStackRemainsStable.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 300,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "seeded-disturbed",
      label: "Seeded Disturbed (2 cm jitter)",
      description:
        "Deterministic seeded horizontal perturbation demonstrating PRNG parity across Node and browser.",
      seed: 42,
      dt: 1 / 60,
      targetSteps: 300,
      params: {
        ...DEFAULT_PARAMS,
        perturbation: 0.02,
      },
      isReference: false,
    },
    {
      id: "heavy-top",
      label: "Heavy Top (5× mass ratio)",
      description:
        "Increases top-to-base density ratio to 5× to stress contact mass-ratio conditioning.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 300,
      params: {
        ...DEFAULT_PARAMS,
        massRatio: 5.0,
      },
      isReference: false,
    },
  ],

  camera: {
    id: "front-quarter",
    label: "Front 3/4",
    projection: "perspective",
    position: [7.5, 5.2, 9.5],
    target: [0, 3.4, 0],
    fov: 42,
  },
  cameraPresets: [
    {
      id: "front-quarter",
      label: "Front 3/4",
      projection: "perspective",
      position: [7.5, 5.2, 9.5],
      target: [0, 3.4, 0],
      fov: 42,
    },
    {
      id: "side-ortho",
      label: "Side Ortho",
      projection: "orthographic",
      position: [14, 3.5, 0],
      target: [0, 3.5, 0],
      orthoHeight: 9.5,
    },
  ],
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: false,
    jointAnchors: false,
    sleepingState: true,
    waterPlane: false,
  },
  sourceFiles: [
    "site/src/scenarios/seven-box-stack.ts",
    "cpp/src/solvers/contact-constraint.cpp",
  ],
  docLinks: [
    { label: "Simulation pipeline", href: "docs/?doc=architecture-pipeline" },
    {
      label: "C++ solver KRB & inertia tests",
      href: "https://github.com/JSideris/Gearbox3D/blob/master/cpp/tests/phase_b_solver_krb_inertia_tests.cpp",
    },
  ],
  relatedTests: [
    "cpp/tests/phase_b_solver_krb_inertia_tests.cpp::SevenBoxTallStackRemainsStable",
  ],

  setup(ctx: ScenarioContext): void {
    const { world, params, rng } = ctx;
    const boxCount = Math.round(Number(params.boxCount ?? 7));
    const massRatio = Number(params.massRatio ?? 1.0);
    const perturbation = Number(params.perturbation ?? 0.0);
    const gravity = Number(params.gravity ?? -9.81);
    const velocityIterations = Math.round(
      Number(params.velocityIterations ?? 10),
    );
    const positionIterations = Math.round(
      Number(params.positionIterations ?? 4),
    );
    const sFriction = Number(params.sFriction ?? 0.7);
    const kFriction = Number(params.kFriction ?? 0.6);
    const restitution = Number(params.restitution ?? 0.0);
    const canSleep = Boolean(params.canSleep ?? false);

    world.setGravity(0, gravity, 0);
    world.setTimeStep(ctx.dt);
    world.setVelocityIterations(velocityIterations);
    world.setPositionIterations(positionIterations);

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

    const boxIds: number[] = [];
    for (let i = 0; i < boxCount; i++) {
      const id = 10 + i;
      const offsetX = perturbation > 0 ? rng.signed() * perturbation : 0;
      const offsetZ = perturbation > 0 ? rng.signed() * perturbation : 0;
      const density =
        massRatio === 1.0
          ? 1.0
          : 1.0 + (massRatio - 1.0) * (i / Math.max(1, boxCount - 1));

      world.createBody({
        id,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        x: offsetX,
        y: 0.5 + i,
        z: offsetZ,
        shape: SHAPES.BOX,
        width: 1.0,
        height: 1.0,
        depth: 1.0,
        density,
        restitution,
        sFriction,
        kFriction,
        canSleep,
      });
      boxIds.push(id);
      ctx.registerVisual({
        bodyId: id,
        shape: "box",
        size: [1, 1, 1],
        colorIndex: i % 3,
        instanceGroup: `stack-box-c${i % 3}`,
      });
    }

    ctx.setMeta("boxIds", boxIds);
    ctx.setMeta("gravityY", gravity);
    ctx.setMeta("expectedTopY", boxCount - 0.5);
  },

  applyAction(ctx: ScenarioContext, action: StepInputAction): void {
    if (action.type === "setGravity") {
      const enabled = Boolean(action.payload.enabled);
      const baseG = Number(ctx.params.gravity ?? -9.81);
      const nextG = enabled ? baseG : 0;
      ctx.world.setGravity(0, nextG, 0);
      ctx.setMeta("gravityY", nextG);
    } else if (action.type === "impulse") {
      const bodyId = Number(action.payload.bodyId);
      const body = ctx.world.getBodyById(bodyId);
      if (body && body.type === BODY_TYPES.DYNAMIC_OBJECT) {
        body.vx += Number(action.payload.vx ?? 0);
        body.vy += Number(action.payload.vy ?? 0);
        body.vz += Number(action.payload.vz ?? 0);
      }
    }
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const { world } = ctx;
    const boxIds = ctx.getMeta<number[]>("boxIds") ?? [];
    const gravityY = ctx.getMeta<number>("gravityY") ?? -9.81;

    let maxLateralDriftM = 0;
    let maxBodySpeedMps = 0;
    let sleepingCount = 0;

    for (const id of boxIds) {
      const b = world.getBodyById(id);
      if (!b) continue;
      const drift = Math.max(Math.abs(b.x), Math.abs(b.z));
      if (drift > maxLateralDriftM) maxLateralDriftM = drift;
      const speed = Math.hypot(b.vx, b.vy, b.vz);
      if (speed > maxBodySpeedMps) maxBodySpeedMps = speed;
      if (b.isSleeping) sleepingCount++;
    }

    const topId = boxIds[boxIds.length - 1];
    const topBody = topId !== undefined ? world.getBodyById(topId) : undefined;
    const topY = topBody ? topBody.y : 0;
    const topSpeedMps = topBody
      ? Math.hypot(topBody.vx, topBody.vy, topBody.vz)
      : 0;

    return {
      maxLateralDriftM,
      topY,
      topSpeedMps,
      maxBodySpeedMps,
      totalEnergyJ: computeMechanicalEnergy(world, Math.abs(gravityY)),
      bodyCount: world.getBodyCount(),
      sleepingCount,
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
  ): InvariantResult[] {
    const results: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];

    if (step === 300) {
      const boxIds = ctx.getMeta<number[]>("boxIds") ?? [];
      const expectedTopY = ctx.getMeta<number>("expectedTopY") ?? 6.5;

      let worstDrift = 0;
      let worstBodyId: number | undefined;
      for (const id of boxIds) {
        const b = ctx.world.getBodyById(id);
        if (!b) continue;
        const drift = Math.max(Math.abs(b.x), Math.abs(b.z));
        if (drift >= worstDrift) {
          worstDrift = drift;
          worstBodyId = id;
        }
      }

      results.push({
        id: "lateral-drift",
        label: "Max box lateral drift (|x|, |z|)",
        passed: worstDrift < 0.12,
        step,
        observed: worstDrift,
        expected: "< 0.12 m",
        unit: "m",
        bodyId: worstDrift >= 0.12 ? worstBodyId : undefined,
      });

      const topY = measurements.topY ?? 0;
      const heightErr = Math.abs(topY - expectedTopY);
      const topId = boxIds[boxIds.length - 1];
      results.push({
        id: "top-height",
        label: `Top box height error (|y - ${expectedTopY.toFixed(1)}|)`,
        passed: heightErr < 0.15,
        step,
        observed: heightErr,
        expected: "< 0.15 m",
        unit: "m",
        bodyId: heightErr >= 0.15 ? topId : undefined,
      });

      const topSpeed = measurements.topSpeedMps ?? 0;
      results.push({
        id: "top-speed",
        label: "Top box linear speed",
        passed: topSpeed < 0.25,
        step,
        observed: topSpeed,
        expected: "< 0.25 m/s",
        unit: "m/s",
        bodyId: topSpeed >= 0.25 ? topId : undefined,
      });
    }

    return results;
  },
};
