import { BODY_TYPES, SHAPES } from "../../../typescript/src/constants.js";
import { checkAllBodiesFinite } from "./metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "./types.js";

const DEFAULT_PARAMS = {
  removeStep: 120,
  sleepTimeRequired: 0.4,
  stackCount: 3,
} as const;

export const disappearingFloorScenario: ScenarioDefinition = {
  id: "disappearing-floor",
  revision: 1,
  title: "Disappearing Floor",
  summary:
    "Sleep island wake-up & swap-and-pop integrity: removing a supporting floor wakes only the sleeping stack resting on it while leaving an unrelated sleeper undisturbed.",
  category: "contact",
  tags: ["sleeping", "wake", "swap-and-pop", "islands", "canonical"],
  learningObjective:
    "Verify targeted sleep-island wake-up when a supporting fixed body is removed via a recorded step-indexed action.",
  requiredCapabilities: ["rigid-body-3d"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "removeStep",
      label: "Floor removal step",
      type: "number",
      unit: "step",
      default: DEFAULT_PARAMS.removeStep,
      min: 40,
      max: 240,
      step: 10,
    },
    {
      key: "sleepTimeRequired",
      label: "Sleep time required",
      type: "number",
      unit: "s",
      default: DEFAULT_PARAMS.sleepTimeRequired,
      min: 0.1,
      max: 1.5,
      step: 0.05,
    },
    {
      key: "stackCount",
      label: "Supported stack height",
      type: "number",
      unit: "count",
      default: DEFAULT_PARAMS.stackCount,
      min: 1,
      max: 6,
      step: 1,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (Remove @ Step 120)",
      description:
        "Stack sleeps on left platform, platform vanishes at step 120, stack wakes & falls while right sleeper stays asleep.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 240,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "early-drop",
      label: "Early Drop (Remove @ Step 60)",
      description:
        "Faster sleep timer with floor removal at step 60.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 200,
      params: { removeStep: 60, sleepTimeRequired: 0.25, stackCount: 3 },
      isReference: false,
    },
  ],

  camera: {
    id: "front-overview",
    label: "Front Overview",
    projection: "perspective",
    position: [0.5, 5.4, 12.2],
    target: [0.5, 2.8, 0],
    fov: 44,
  },
  cameraPresets: [
    {
      id: "front-overview",
      label: "Front Overview",
      projection: "perspective",
      position: [0.5, 5.4, 12.2],
      target: [0.5, 2.8, 0],
      fov: 44,
    },
    {
      id: "left-stack",
      label: "Left Stack Close-Up",
      projection: "perspective",
      position: [-6.5, 4.6, 6.2],
      target: [-2.5, 3.0, 0],
      fov: 42,
    },
  ],
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: false,
    jointAnchors: false,
    sleepingState: true,
    waterPlane: false,
  },
  sourceFiles: ["site/src/scenarios/disappearing-floor.ts"],
  failureSignature:
    "If body removal fails to wake contacting sleepers, the left stack hangs mid-air after floor removal; if wake propagation leaks across islands, the right sleeper wakes or shifts.",
  docLinks: [{ label: "Sleep & Swap-and-Pop Architecture", href: "docs/?doc=lifecycle" }],
  relatedTests: ["site/tests/phase2-headless.test.mjs"],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const removeStep = Math.max(10, Math.round(Number(params.removeStep ?? 120)));
    const sleepTimeRequired = Math.max(
      0.05,
      Number(params.sleepTimeRequired ?? 0.4),
    );
    const stackCount = Math.max(1, Math.round(Number(params.stackCount ?? 3)));

    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setVelocityIterations(10);
    world.setPositionIterations(4);

    // Safety floor plane (id: 1)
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
      restitution: 0.0,
      sFriction: 0.7,
      kFriction: 0.6,
    });
    ctx.registerVisual({
      bodyId: 1,
      shape: "plane",
      hiddenInShowcase: true,
    });

    // Left removable fixed floor (id: 2)
    world.createBody({
      id: 2,
      type: BODY_TYPES.FIXED_OBJECT,
      x: -2.5,
      y: 2.0,
      z: 0,
      shape: SHAPES.BOX,
      width: 3.2,
      height: 0.4,
      depth: 3.2,
      restitution: 0.0,
      sFriction: 0.75,
      kFriction: 0.65,
    });
    ctx.registerVisual({
      bodyId: 2,
      shape: "box",
      size: [3.2, 0.4, 3.2],
      colorHex: 0xd96b27,
    });

    // Right permanent pedestal (id: 3)
    world.createBody({
      id: 3,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 3.5,
      y: 2.0,
      z: 0,
      shape: SHAPES.BOX,
      width: 2.4,
      height: 0.4,
      depth: 2.4,
      restitution: 0.0,
      sFriction: 0.75,
      kFriction: 0.65,
    });
    ctx.registerVisual({
      bodyId: 3,
      shape: "box",
      size: [2.4, 0.4, 2.4],
      colorIndex: 1,
    });

    // Supported stack on left removable floor (ids: 10..10+stackCount-1)
    const supportedIds: number[] = [];
    for (let i = 0; i < stackCount; i++) {
      const id = 10 + i;
      world.createBody({
        id,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        x: -2.5,
        y: 2.2 + 0.5 + i,
        z: 0,
        shape: SHAPES.BOX,
        width: 1.0,
        height: 1.0,
        depth: 1.0,
        density: 1.0,
        restitution: 0.0,
        sFriction: 0.75,
        kFriction: 0.65,
        canSleep: true,
        sleepTimeRequired,
      });
      ctx.registerVisual({
        bodyId: id,
        shape: "box",
        size: [1, 1, 1],
        colorIndex: i % 3,
      });
      supportedIds.push(id);
    }

    // Unrelated sleeper on right permanent pedestal (id: 20)
    const unrelated = world.createBody({
      id: 20,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: 3.5,
      y: 2.7,
      z: 0,
      shape: SHAPES.BOX,
      width: 1.0,
      height: 1.0,
      depth: 1.0,
      density: 1.0,
      restitution: 0.0,
      sFriction: 0.75,
      kFriction: 0.65,
      canSleep: true,
      sleepTimeRequired,
    });
    ctx.registerVisual({
      bodyId: 20,
      shape: "box",
      size: [1, 1, 1],
      colorIndex: 2,
    });

    // Schedule built-in floor removal action at step === removeStep
    ctx.scheduleScenarioAction({
      step: removeStep,
      type: "removeBody",
      payload: { bodyId: 2 },
    });

    ctx.setMeta("removeStep", removeStep);
    ctx.setMeta("supportedIds", supportedIds);
    ctx.setMeta("unrelatedRefPos", [unrelated.x, unrelated.y, unrelated.z]);
    ctx.setMeta("wakeLatencySteps", -1);
  },

  measure(ctx: ScenarioContext, step: number): Record<string, number> {
    const { world } = ctx;
    const removeStep = ctx.getMeta<number>("removeStep") ?? 120;
    const supportedIds = ctx.getMeta<number[]>("supportedIds") ?? [];

    const supportPresent = world.getBodyById(2) ? 1 : 0;

    let supportedAwakeCount = 0;
    let supportedSleepingCount = 0;
    let supportedMinY = Infinity;

    for (const id of supportedIds) {
      const b = world.getBodyById(id);
      if (!b) continue;
      if (b.isSleeping) supportedSleepingCount++;
      else supportedAwakeCount++;
      if (b.y < supportedMinY) supportedMinY = b.y;
    }
    if (!Number.isFinite(supportedMinY)) supportedMinY = 0;

    // Capture unrelated body's settled reference pose just before removal
    const unrelated = world.getBodyById(20);
    if (step === removeStep - 1 && unrelated) {
      ctx.setMeta("unrelatedRefPos", [unrelated.x, unrelated.y, unrelated.z]);
    }
    const refPos = ctx.getMeta<[number, number, number]>("unrelatedRefPos") ?? [
      3.5, 2.7, 0,
    ];
    const unrelatedAsleep = unrelated && unrelated.isSleeping ? 1 : 0;
    const unrelatedDisplacementM = unrelated
      ? Math.hypot(
          unrelated.x - refPos[0],
          unrelated.y - refPos[1],
          unrelated.z - refPos[2],
        )
      : 0;

    let wakeLatencySteps = ctx.getMeta<number>("wakeLatencySteps") ?? -1;
    if (
      wakeLatencySteps < 0 &&
      step > removeStep &&
      supportPresent === 0 &&
      supportedAwakeCount > 0
    ) {
      wakeLatencySteps = step - removeStep;
      ctx.setMeta("wakeLatencySteps", wakeLatencySteps);
    }

    let sleepingCount = 0;
    world.iterateBodies((b) => {
      if (b.isSleeping) sleepingCount++;
    });

    return {
      supportPresent,
      supportedAwakeCount,
      supportedSleepingCount,
      supportedMinY,
      wakeLatencySteps: wakeLatencySteps < 0 ? 0 : wakeLatencySteps,
      unrelatedAsleep,
      unrelatedDisplacementM,
      sleepingCount,
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
  ): InvariantResult[] {
    const results: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];
    const removeStep = ctx.getMeta<number>("removeStep") ?? 120;
    const supportedIds = ctx.getMeta<number[]>("supportedIds") ?? [];

    if (step === removeStep - 1) {
      const allSupportedAsleep =
        (measurements.supportedSleepingCount ?? 0) === supportedIds.length;
      results.push({
        id: "pre-removal-sleep",
        label: "Supported stack asleep before floor removal",
        passed: allSupportedAsleep && (measurements.unrelatedAsleep ?? 0) === 1,
        step,
        observed: measurements.supportedSleepingCount ?? 0,
        expected: `${supportedIds.length} supported + unrelated asleep`,
      });
    }

    const postCheckStep = removeStep + 120;
    if (step === postCheckStep) {
      const awakeOrFallen =
        (measurements.supportedAwakeCount ?? 0) >= 1 ||
        (measurements.supportedMinY ?? 99) < 1.5;
      const wakeLatency = ctx.getMeta<number>("wakeLatencySteps") ?? 999;
      const unrelatedAsleep = measurements.unrelatedAsleep ?? 0;
      const unrelatedDisp = measurements.unrelatedDisplacementM ?? 0;

      results.push({
        id: "supported-woke-and-fell",
        label: "Supported stack woke and fell after floor removal",
        passed: awakeOrFallen,
        step,
        observed: measurements.supportedMinY ?? 0,
        expected: "awake >= 1 or minY < 1.5 m",
        unit: "m",
      });

      results.push({
        id: "wake-latency",
        label: "Wake latency after floor removal",
        passed: wakeLatency >= 0 && wakeLatency <= 15,
        step,
        observed: wakeLatency,
        expected: "<= 15 steps",
        unit: "steps",
      });

      results.push({
        id: "unrelated-remains-asleep",
        label: "Unrelated sleeper remains asleep",
        passed: unrelatedAsleep === 1,
        step,
        observed: unrelatedAsleep,
        expected: "1 (asleep)",
        bodyId: unrelatedAsleep !== 1 ? 20 : undefined,
      });

      results.push({
        id: "unrelated-undisturbed",
        label: "Unrelated sleeper displacement",
        passed: unrelatedDisp < 0.01,
        step,
        observed: unrelatedDisp,
        expected: "< 0.01 m",
        unit: "m",
        bodyId: unrelatedDisp >= 0.01 ? 20 : undefined,
      });
    }

    return results;
  },
};
