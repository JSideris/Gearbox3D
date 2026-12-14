import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite, quatFromAxisAngle } from "../metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "../types.js";

const DEFAULT_PARAMS = {
  rampAngleDeg: 20,
  highStaticFriction: 0.8,
  lowKineticFriction: 0.05,
} as const;

export const inclinedFrictionRampScenario: ScenarioDefinition = {
  id: "inclined-friction-ramp",
  revision: 1,
  title: "Inclined Friction Ramp",
  summary:
    "20° inclined plane comparing a high-friction box (μ_s = 0.8 > tan 20° ≈ 0.364) that holds static equilibrium against a low-friction box (μ_k = 0.05) that slides smoothly down-ramp.",
  category: "contact",
  tags: ["friction", "coulomb", "ramp", "static-vs-kinetic"],
  learningObjective:
    "Verify 2-axis Coulomb static vs. kinetic friction cone thresholds on an inclined surface.",
  failureSignature:
    "Broken static friction allows the high-μ box to creep down the 20° ramp; excessive numerical sticking stalls the low-μ box.",
  requiredCapabilities: ["rigid-body-3d"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "rampAngleDeg",
      label: "Ramp inclination",
      type: "number",
      unit: "deg",
      default: DEFAULT_PARAMS.rampAngleDeg,
      min: 5,
      max: 40,
      step: 1,
    },
    {
      key: "highStaticFriction",
      label: "High-μ static friction",
      type: "number",
      default: DEFAULT_PARAMS.highStaticFriction,
      min: 0.1,
      max: 1.5,
      step: 0.05,
    },
    {
      key: "lowKineticFriction",
      label: "Low-μ kinetic friction",
      type: "number",
      default: DEFAULT_PARAMS.lowKineticFriction,
      min: 0,
      max: 0.5,
      step: 0.01,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (20° · μ=0.8 vs μ=0.05)",
      description:
        "Matches InclinedPlaneFrictionHoldsHighFrictionAndSlidesLowFriction.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 120,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "steep-ramp",
      label: "Steep Ramp (35°)",
      description: "Steeper slope near the μ = 0.7 threshold.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 120,
      params: { rampAngleDeg: 35, highStaticFriction: 0.85, lowKineticFriction: 0.05 },
      isReference: false,
    },
  ],

  camera: {
    id: "side",
    label: "Ramp Side 3/4",
    projection: "perspective",
    position: [1.5, 4.5, 11.5],
    target: [0, 1.8, 0],
    fov: 44,
  },
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: false,
    jointAnchors: false,
    sleepingState: true,
    waterPlane: false,
  },
  sourceFiles: ["site/src/scenarios/catalogue/inclined-friction-ramp.ts"],
  docLinks: [{ label: "2-Axis Coulomb Friction", href: "docs/?doc=collisions" }],
  relatedTests: [
    "cpp/tests/collision_and_energy_tests.cpp::InclinedPlaneFrictionHoldsHighFrictionAndSlidesLowFriction",
  ],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const angleRad = (Number(params.rampAngleDeg ?? 20) * Math.PI) / 180;
    const highMu = Number(params.highStaticFriction ?? 0.8);
    const lowMu = Number(params.lowKineticFriction ?? 0.05);

    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    // Ramp tilted downward toward +X (rotate around Z by -angleRad)
    const [rqx, rqy, rqz, rqw] = quatFromAxisAngle(0, 0, 1, -angleRad);
    const rampHalfH = 0.25;
    const rampCenterY = 2.0;

    // Two side-by-side ramps (z = -1.8 high friction, z = +1.8 low friction)
    world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 0,
      y: rampCenterY,
      z: -1.8,
      qx: rqx,
      qy: rqy,
      qz: rqz,
      qw: rqw,
      shape: SHAPES.BOX,
      width: 14,
      height: rampHalfH * 2,
      depth: 2.6,
      sFriction: highMu,
      kFriction: highMu,
      restitution: 0.0,
    });
    ctx.registerVisual({
      bodyId: 1,
      shape: "box",
      size: [14, rampHalfH * 2, 2.6],
      colorIndex: 1,
    });

    world.createBody({
      id: 2,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 0,
      y: rampCenterY,
      z: 1.8,
      qx: rqx,
      qy: rqy,
      qz: rqz,
      qw: rqw,
      shape: SHAPES.BOX,
      width: 14,
      height: rampHalfH * 2,
      depth: 2.6,
      sFriction: lowMu,
      kFriction: lowMu,
      restitution: 0.0,
    });
    ctx.registerVisual({
      bodyId: 2,
      shape: "box",
      size: [14, rampHalfH * 2, 2.6],
      colorIndex: 2,
    });

    // Place boxes aligned with ramp normal at local (-3, rampHalfH + 0.5, 0)
    const localX = -3.0;
    const localY = rampHalfH + 0.5;
    const c = Math.cos(-angleRad);
    const s = Math.sin(-angleRad);
    const startX = localX * c - localY * s;
    const startY = rampCenterY + localX * s + localY * c;

    world.createBody({
      id: 10,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: startX,
      y: startY,
      z: -1.8,
      qx: rqx,
      qy: rqy,
      qz: rqz,
      qw: rqw,
      shape: SHAPES.BOX,
      width: 1.0,
      height: 1.0,
      depth: 1.0,
      density: 1.0,
      sFriction: highMu,
      kFriction: highMu,
      restitution: 0.0,
      canSleep: false,
    });
    ctx.registerVisual({ bodyId: 10, shape: "box", size: [1, 1, 1], colorIndex: 0 });

    world.createBody({
      id: 11,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: startX,
      y: startY,
      z: 1.8,
      qx: rqx,
      qy: rqy,
      qz: rqz,
      qw: rqw,
      shape: SHAPES.BOX,
      width: 1.0,
      height: 1.0,
      depth: 1.0,
      density: 1.0,
      sFriction: lowMu,
      kFriction: lowMu,
      restitution: 0.0,
      canSleep: false,
    });
    ctx.registerVisual({ bodyId: 11, shape: "box", size: [1, 1, 1], colorHex: 0x0ea5e9 });

    ctx.setMeta("startPos", [startX, startY]);
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const start = ctx.getMeta<[number, number]>("startPos") ?? [0, 0];
    const highBox = ctx.world.getBodyById(10);
    const lowBox = ctx.world.getBodyById(11);

    const highDispM = highBox
      ? Math.hypot(highBox.x - start[0], highBox.y - start[1])
      : 0;
    const lowDispM = lowBox
      ? Math.hypot(lowBox.x - start[0], lowBox.y - start[1])
      : 0;

    return {
      highMuDisplacementM: highDispM,
      lowMuDisplacementM: lowDispM,
      highMuSpeedMps: highBox ? Math.hypot(highBox.vx, highBox.vy, highBox.vz) : 0,
      lowMuSpeedMps: lowBox ? Math.hypot(lowBox.vx, lowBox.vy, lowBox.vz) : 0,
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
  ): InvariantResult[] {
    const results: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];
    if (step === 120) {
      results.push({
        id: "high-mu-holds-static",
        label: "High-friction box holds on 20° ramp",
        passed: (measurements.highMuDisplacementM ?? 9) < 0.15,
        step,
        observed: measurements.highMuDisplacementM ?? 9,
        expected: "< 0.15 m",
        unit: "m",
        bodyId: 10,
      });
      results.push({
        id: "low-mu-slides",
        label: "Low-friction box slides smoothly down ramp",
        passed: (measurements.lowMuDisplacementM ?? 0) > 2.5,
        step,
        observed: measurements.lowMuDisplacementM ?? 0,
        expected: "> 2.5 m",
        unit: "m",
        bodyId: 11,
      });
    }
    return results;
  },
};
