import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import type { HingeJoint } from "../../../../typescript/src/joints.js";
import { checkAllBodiesFinite } from "../metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "../types.js";

const DEFAULT_PARAMS = {
  gearRatio: 1.5,
  motorSpeed: 6.0,
  maxTorque: 200.0,
} as const;

export const multiTurnGearsScenario: ScenarioDefinition = {
  id: "multi-turn-gears",
  revision: 1,
  title: "Multi-Turn Unwrapped Gears",
  summary:
    "Motorized HingeJoint coupled via GearJoint driven past 2.5π rad: unwrapped angle increases monotonically with zero ±π wrap discontinuity.",
  category: "machinery",
  tags: ["regression", "hinge", "gear", "multi-turn", "joints"],
  learningObjective:
    "Verify continuous unwrapped hinge angle tracking and multi-revolution gear coupling without atan2 wraparound snaps.",
  failureSignature:
    "Wrapping hinge angle into [-π, π] introduces a 2π discontinuity at each half-turn, causing the GearJoint to snap violently.",
  requiredCapabilities: ["rigid-body-3d", "joints-hinge", "joints-gear"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "gearRatio",
      label: "Gear ratio",
      type: "number",
      default: DEFAULT_PARAMS.gearRatio,
      min: 0.5,
      max: 4.0,
      step: 0.25,
    },
    {
      key: "motorSpeed",
      label: "Drive motor speed",
      type: "number",
      unit: "rad/s",
      default: DEFAULT_PARAMS.motorSpeed,
      min: 1.0,
      max: 14.0,
      step: 0.5,
    },
    {
      key: "maxTorque",
      label: "Max motor torque",
      type: "number",
      unit: "N·m",
      default: DEFAULT_PARAMS.maxTorque,
      min: 20,
      max: 400,
      step: 20,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (Ratio 1.5 · >2.5π rad)",
      description:
        "Matches HingeMultiTurnUnwrappedAngleAndGearCoupling across 95 steps.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 95,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "high-ratio",
      label: "High Ratio (3:1 Fast)",
      description: "Drives a 3:1 gear train at 8 rad/s.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 120,
      params: { gearRatio: 3.0, motorSpeed: 8.0, maxTorque: 250.0 },
      isReference: false,
    },
  ],

  camera: {
    id: "top-angle",
    label: "Top 3/4",
    projection: "perspective",
    position: [2.5, 6.2, 7.5],
    target: [2.5, 0, 0],
    fov: 44,
  },
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: true,
    jointAnchors: true,
    sleepingState: false,
    waterPlane: false,
  },
  sourceFiles: ["site/src/scenarios/regression/multi-turn-gears.ts"],
  docLinks: [{ label: "Joints & Gear Coupling", href: "docs/?doc=joints" }],
  relatedTests: [
    "cpp/tests/phase_c_joints_and_simd_perf_tests.cpp::HingeMultiTurnUnwrappedAngleAndGearCoupling",
  ],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const ratio = Number(params.gearRatio ?? 1.5);
    const motorSpeed = Number(params.motorSpeed ?? 6.0);
    const maxTorque = Number(params.maxTorque ?? 200.0);

    world.setTimeStep(ctx.dt);
    world.setGravity(0, 0, 0);

    const base1 = world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 0,
      y: 0,
      z: 0,
      shape: SHAPES.BOX,
      width: 0.4,
      height: 0.4,
      depth: 0.4,
      categoryBits: 0x1,
      maskBits: 0x0,
    });
    const rotor1 = world.createBody({
      id: 2,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: 0,
      y: 0,
      z: 0,
      shape: SHAPES.BOX,
      width: 1.8,
      height: 0.25,
      depth: 0.25,
      density: 1.0,
      canSleep: false,
      categoryBits: 0x2,
      maskBits: 0x0,
    });
    const base2 = world.createBody({
      id: 3,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 5,
      y: 0,
      z: 0,
      shape: SHAPES.BOX,
      width: 0.4,
      height: 0.4,
      depth: 0.4,
      categoryBits: 0x1,
      maskBits: 0x0,
    });
    const rotor2 = world.createBody({
      id: 4,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: 5,
      y: 0,
      z: 0,
      shape: SHAPES.BOX,
      width: 1.8,
      height: 0.25,
      depth: 0.25,
      density: 1.0,
      canSleep: false,
      categoryBits: 0x2,
      maskBits: 0x0,
    });

    ctx.registerVisual({ bodyId: 1, shape: "box", size: [0.4, 0.4, 0.4], colorIndex: 1 });
    ctx.registerVisual({ bodyId: 2, shape: "box", size: [1.8, 0.25, 0.25], colorIndex: 0 });
    ctx.registerVisual({ bodyId: 3, shape: "box", size: [0.4, 0.4, 0.4], colorIndex: 1 });
    ctx.registerVisual({ bodyId: 4, shape: "box", size: [1.8, 0.25, 0.25], colorIndex: 2 });

    const h1 = world.createHingeJoint(base1, rotor1, {
      id: 10,
      anchorA: { x: 0, y: 0, z: 0 },
      anchorB: { x: 0, y: 0, z: 0 },
      axisA: { x: 0, y: 1, z: 0 },
      axisB: { x: 0, y: 1, z: 0 },
      enableMotor: true,
      motorSpeed,
      maxMotorTorque: maxTorque,
    });
    const h2 = world.createHingeJoint(base2, rotor2, {
      id: 11,
      anchorA: { x: 0, y: 0, z: 0 },
      anchorB: { x: 0, y: 0, z: 0 },
      axisA: { x: 0, y: 1, z: 0 },
      axisB: { x: 0, y: 1, z: 0 },
    });
    world.createGearJoint(h1, h2, { id: 12, ratio });

    const c0 = h1.getJointAngle() + ratio * h2.getJointAngle();
    ctx.setMeta("h1", h1);
    ctx.setMeta("h2", h2);
    ctx.setMeta("ratio", ratio);
    ctx.setMeta("c0", c0);
    ctx.setMeta("prevQ1", h1.getJointAngle());
    ctx.setMeta("wrapViolations", 0);
    ctx.setMeta("maxGearErr", 0);
  },

  measure(ctx: ScenarioContext, step: number): Record<string, number> {
    const h1 = ctx.getMeta<HingeJoint>("h1");
    const h2 = ctx.getMeta<HingeJoint>("h2");
    const ratio = ctx.getMeta<number>("ratio") ?? 1.5;
    const c0 = ctx.getMeta<number>("c0") ?? 0;

    const q1 = h1 ? h1.getJointAngle() : 0;
    const q2 = h2 ? h2.getJointAngle() : 0;
    const prevQ1 = ctx.getMeta<number>("prevQ1") ?? q1;
    let wrapViolations = ctx.getMeta<number>("wrapViolations") ?? 0;
    if (step > 0 && (q1 < prevQ1 - 0.02 || q1 - prevQ1 > 0.6)) {
      wrapViolations++;
    }
    ctx.setMeta("prevQ1", q1);
    ctx.setMeta("wrapViolations", wrapViolations);

    const gearErr = Math.abs(q1 + ratio * q2 - c0);
    const maxGearErr = Math.max(ctx.getMeta<number>("maxGearErr") ?? 0, gearErr);
    ctx.setMeta("maxGearErr", maxGearErr);

    return {
      hinge1AngleRad: q1,
      hinge2AngleRad: q2,
      gearErrorRad: gearErr,
      maxGearErrorRad: maxGearErr,
      wrapViolations,
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
  ): InvariantResult[] {
    const results: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];
    if (step === 95) {
      results.push({
        id: "monotonic-unwrapped-angle",
        label: "Hinge 1 unwrapped past 2.5π rad without wrap jump",
        passed:
          (measurements.hinge1AngleRad ?? 0) > 7.5 &&
          (measurements.wrapViolations ?? 1) === 0,
        step,
        observed: measurements.hinge1AngleRad ?? 0,
        expected: "> 7.5 rad & 0 wrap jumps",
        unit: "rad",
        bodyId: 2,
      });
      results.push({
        id: "gear-coupling-error",
        label: "Max gear coupling drift |q1 + r·q2 - c0|",
        passed: (measurements.maxGearErrorRad ?? 9) < 0.15,
        step,
        observed: measurements.maxGearErrorRad ?? 9,
        expected: "< 0.15 rad",
        unit: "rad",
        bodyId: 4,
      });
    }
    return results;
  },
};
