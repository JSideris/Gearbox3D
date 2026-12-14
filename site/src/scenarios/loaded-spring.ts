import { BODY_TYPES, SHAPES } from "../../../typescript/src/constants.js";
import { checkAllBodiesFinite } from "./metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "./types.js";

const DEFAULT_PARAMS = {
  loadMass: 2.0,
  frequencyHz: 3.0,
  dampingRatio: 0.6,
  restLength: 1.6,
  floorStopY: 0.0,
} as const;

export const loadedSpringScenario: ScenarioDefinition = {
  id: "loaded-spring",
  revision: 1,
  title: "Loaded Spring",
  summary:
    "Interleaved PGS showcase: a dynamic platform suspended by a soft SpringJoint supporting a contacting heavy load box without tunneling or starvation.",
  category: "machinery",
  tags: ["spring", "contacts", "interleaved-pgs", "joints", "canonical"],
  learningObjective:
    "Verify that interleaved PGS (joints -> contacts -> soft springs) keeps soft bilateral springs responsive while holding hard unilateral contacts solid.",
  requiredCapabilities: ["rigid-body-3d", "joints-spring"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "loadMass",
      label: "Load mass",
      type: "number",
      unit: "kg",
      default: DEFAULT_PARAMS.loadMass,
      min: 0.5,
      max: 15.0,
      step: 0.5,
    },
    {
      key: "frequencyHz",
      label: "Spring frequency",
      type: "number",
      unit: "Hz",
      default: DEFAULT_PARAMS.frequencyHz,
      min: 0.5,
      max: 10.0,
      step: 0.25,
    },
    {
      key: "dampingRatio",
      label: "Damping ratio",
      type: "number",
      default: DEFAULT_PARAMS.dampingRatio,
      min: 0.05,
      max: 2.0,
      step: 0.05,
    },
    {
      key: "restLength",
      label: "Spring rest length",
      type: "number",
      unit: "m",
      default: DEFAULT_PARAMS.restLength,
      min: 0.8,
      max: 3.0,
      step: 0.1,
    },
    {
      key: "floorStopY",
      label: "Safety floor Y",
      type: "number",
      unit: "m",
      default: DEFAULT_PARAMS.floorStopY,
      min: -2.0,
      max: 1.0,
      step: 0.2,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (2 kg · 3 Hz · ζ=0.6)",
      description:
        "Critically damped suspension platform carrying a 2 kg contacting payload.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 240,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "heavy-load",
      label: "Heavy Load (8 kg)",
      description:
        "4× heavier payload compressing the suspension while preserving hard contact support.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 240,
      params: { ...DEFAULT_PARAMS, loadMass: 8.0 },
      isReference: false,
    },
    {
      id: "underdamped",
      label: "Underdamped Oscillation (ζ=0.1)",
      description:
        "Low damping ratio demonstrating sustained vertical spring oscillation with riding load.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 300,
      params: { ...DEFAULT_PARAMS, dampingRatio: 0.1 },
      isReference: false,
    },
  ],

  camera: {
    id: "front-quarter",
    label: "Front 3/4",
    projection: "perspective",
    position: [5.5, 4.2, 7.8],
    target: [0, 2.7, 0],
    fov: 42,
  },
  cameraPresets: [
    {
      id: "front-quarter",
      label: "Front 3/4",
      projection: "perspective",
      position: [5.5, 4.2, 7.8],
      target: [0, 2.7, 0],
      fov: 42,
    },
    {
      id: "side-ortho",
      label: "Side Ortho",
      projection: "orthographic",
      position: [10, 2.8, 0],
      target: [0, 2.8, 0],
      orthoHeight: 6.8,
    },
  ],
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: false,
    jointAnchors: true,
    sleepingState: false,
    waterPlane: false,
  },
  sourceFiles: ["site/src/scenarios/loaded-spring.ts"],
  docLinks: [{ label: "Interleaved PGS Solver", href: "docs/?doc=joints" }],
  relatedTests: ["site/tests/phase2-headless.test.mjs"],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const loadMass = Math.max(0.1, Number(params.loadMass ?? 2.0));
    const frequencyHz = Math.max(0.2, Number(params.frequencyHz ?? 3.0));
    const dampingRatio = Math.max(0.01, Number(params.dampingRatio ?? 0.6));
    const restLength = Math.max(0.5, Number(params.restLength ?? 1.6));
    const floorStopY = Number(params.floorStopY ?? 0.0);

    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setVelocityIterations(10);
    world.setPositionIterations(4);

    // Safety floor plane (id: 1)
    world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 0,
      y: floorStopY,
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

    // Overhead fixed anchor (id: 2)
    const anchorY = 4.5;
    const anchor = world.createBody({
      id: 2,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 0,
      y: anchorY,
      z: 0,
      shape: SHAPES.SPHERE,
      radius: 0.22,
      isSensor: true,
    });
    ctx.registerVisual({
      bodyId: 2,
      shape: "sphere",
      radius: 0.22,
      colorIndex: 1,
    });

    // Dynamic suspended platform (id: 10): 2.0 x 0.4 x 2.0 -> volume 1.6 -> density 1.25 => mass 2.0 kg
    const platformY = anchorY - restLength;
    const platform = world.createBody({
      id: 10,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: 0,
      y: platformY,
      z: 0,
      shape: SHAPES.BOX,
      width: 2.0,
      height: 0.4,
      depth: 2.0,
      density: 2.0 / 1.6,
      restitution: 0.0,
      sFriction: 0.8,
      kFriction: 0.7,
      canSleep: false,
    });
    ctx.registerVisual({
      bodyId: 10,
      shape: "box",
      size: [2.0, 0.4, 2.0],
      colorIndex: 2,
    });

    // SpringJoint (id: 100) connecting anchor to platform center
    world.createSpringJoint(anchor, platform, {
      id: 100,
      anchorA: { x: 0, y: 0, z: 0 },
      anchorB: { x: 0, y: 0, z: 0 },
      length: restLength,
      frequencyHz,
      dampingRatio,
    });

    // Load box (id: 11): 1.0 x 1.0 x 1.0 resting on top of platform
    world.createBody({
      id: 11,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: 0,
      y: platformY + 0.2 + 0.5,
      z: 0,
      shape: SHAPES.BOX,
      width: 1.0,
      height: 1.0,
      depth: 1.0,
      density: loadMass,
      restitution: 0.0,
      sFriction: 0.8,
      kFriction: 0.7,
      canSleep: false,
    });
    ctx.registerVisual({
      bodyId: 11,
      shape: "box",
      size: [1.0, 1.0, 1.0],
      colorIndex: 0,
    });

    ctx.setMeta("restLength", restLength);
    ctx.setMeta("dampingRatio", dampingRatio);
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const { world } = ctx;
    const restLength = ctx.getMeta<number>("restLength") ?? 1.6;
    const anchor = world.getBodyById(2);
    const platform = world.getBodyById(10);
    const load = world.getBodyById(11);
    const spring = world.getJointById(100);

    const springLengthM =
      anchor && platform
        ? Math.hypot(
            platform.x - anchor.x,
            platform.y - anchor.y,
            platform.z - anchor.z,
          )
        : restLength;
    const springErrorM = springLengthM - restLength;
    const platformY = platform ? platform.y : 0;
    const loadY = load ? load.y : 0;
    const expectedGap = 0.2 + 0.5;
    const estimatedPenetrationM = Math.max(0, platformY + expectedGap - loadY);
    const rf = spring?.getReactionForce() ?? { x: 0, y: 0, z: 0 };
    const springReactionForceN = Math.hypot(rf.x, rf.y, rf.z);

    return {
      springLengthM,
      springErrorM,
      platformY,
      loadY,
      estimatedPenetrationM,
      springReactionForceN,
      platformVy: platform ? platform.vy : 0,
      loadVy: load ? load.vy : 0,
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
  ): InvariantResult[] {
    const results: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];
    const dampingRatio = ctx.getMeta<number>("dampingRatio") ?? 0.6;

    if (step === 240) {
      const platformY = measurements.platformY ?? 0;
      const loadY = measurements.loadY ?? 0;
      const pen = measurements.estimatedPenetrationM ?? 0;
      const platformVy = Math.abs(measurements.platformVy ?? 0);

      results.push({
        id: "no-tunneling",
        label: "Load remains above platform (loadY > platformY + 0.55 m)",
        passed: loadY > platformY + 0.55,
        step,
        observed: loadY - platformY,
        expected: "> 0.55 m",
        unit: "m",
        bodyId: loadY <= platformY + 0.55 ? 11 : undefined,
      });

      results.push({
        id: "contact-penetration",
        label: "Estimated contact penetration",
        passed: pen < 0.08,
        step,
        observed: pen,
        expected: "< 0.08 m",
        unit: "m",
        bodyId: pen >= 0.08 ? 11 : undefined,
      });

      if (dampingRatio >= 0.4) {
        results.push({
          id: "platform-settling",
          label: "Platform settled vertical speed (|vy|)",
          passed: platformVy < 0.25,
          step,
          observed: platformVy,
          expected: "< 0.25 m/s",
          unit: "m/s",
          bodyId: platformVy >= 0.25 ? 10 : undefined,
        });
      }
    }

    return results;
  },
};
