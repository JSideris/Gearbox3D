import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import type { HingeJoint, SliderJoint } from "../../../../typescript/src/joints.js";
import { checkAllBodiesFinite } from "../metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "../types.js";

const DEFAULT_PARAMS = {
  gearRatio: 2.0,
  motorSpeed: 3.0,
} as const;

export const gearRackAndPinionScenario: ScenarioDefinition = {
  id: "gear-rack-and-pinion",
  revision: 1,
  title: "Gear Rack & Pinion",
  summary:
    "Motorized HingeJoint pinion coupled via GearJoint to an off-center SliderJoint carriage, preserving θ + r·x = const with accurate lever-arm torque transfer.",
  category: "machinery",
  tags: ["gear", "slider", "hinge", "lever-arm", "machinery"],
  learningObjective:
    "Verify Hinge-to-Slider GearJoint coupling with off-center anchor lever arm r × axis.",
  failureSignature:
    "Omitting the off-center lever arm in the GearJoint slider Jacobian breaks θ + r·x conservation or stalls carriage translation.",
  requiredCapabilities: ["rigid-body-3d", "joints-hinge", "joints-slider", "joints-gear"],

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
      label: "Pinion motor speed",
      type: "number",
      unit: "rad/s",
      default: DEFAULT_PARAMS.motorSpeed,
      min: 0.5,
      max: 8.0,
      step: 0.5,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (Ratio 2.0 · Off-Center Rail)",
      description:
        "Matches GearJointOffCenterSliderLeverArmCoupling across 80 steps.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 80,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "fast-drive",
      label: "Fast Drive (6 rad/s)",
      description: "Higher pinion velocity for longer rack travel.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 100,
      params: { gearRatio: 1.5, motorSpeed: 6.0 },
      isReference: false,
    },
  ],

  camera: {
    id: "front",
    label: "Front 3/4",
    projection: "perspective",
    position: [2.5, 4.2, 9.5],
    target: [2.5, 0, 0],
    fov: 44,
  },
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: false,
    jointAnchors: true,
    sleepingState: false,
    waterPlane: false,
  },
  sourceFiles: ["site/src/scenarios/catalogue/gear-rack-and-pinion.ts"],
  docLinks: [{ label: "Gear & Slider Joints", href: "docs/?doc=joints" }],
  relatedTests: [
    "cpp/tests/phase_c_joints_and_simd_perf_tests.cpp::GearJointOffCenterSliderLeverArmCoupling",
  ],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const ratio = Number(params.gearRatio ?? 2.0);
    const motorSpeed = Number(params.motorSpeed ?? 3.0);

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
    const pinion = world.createBody({
      id: 2,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: 0,
      y: 0,
      z: 0,
      shape: SHAPES.BOX,
      width: 1.4,
      height: 0.3,
      depth: 0.3,
      density: 1.0,
      canSleep: false,
      categoryBits: 0x2,
      maskBits: 0x0,
    });
    const rail = world.createBody({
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
    const carriage = world.createBody({
      id: 4,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: 5,
      y: -0.8,
      z: 0,
      shape: SHAPES.BOX,
      width: 0.9,
      height: 0.9,
      depth: 0.9,
      density: 1.0,
      canSleep: false,
      categoryBits: 0x2,
      maskBits: 0x0,
    });

    ctx.registerVisual({ bodyId: 1, shape: "box", size: [0.4, 0.4, 0.4], colorIndex: 1 });
    ctx.registerVisual({ bodyId: 2, shape: "box", size: [1.4, 0.3, 0.3], colorIndex: 0 });
    ctx.registerVisual({ bodyId: 3, shape: "box", size: [0.4, 0.4, 0.4], colorIndex: 1 });
    ctx.registerVisual({ bodyId: 4, shape: "box", size: [0.9, 0.9, 0.9], colorIndex: 2 });

    const hinge = world.createHingeJoint(base1, pinion, {
      id: 10,
      anchorA: { x: 0, y: 0, z: 0 },
      anchorB: { x: 0, y: 0, z: 0 },
      axisA: { x: 0, y: 1, z: 0 },
      axisB: { x: 0, y: 1, z: 0 },
      enableMotor: true,
      motorSpeed,
      maxMotorTorque: 120.0,
    });
    const slider = world.createSliderJoint(rail, carriage, {
      id: 11,
      anchorA: { x: 0, y: 0, z: 0 },
      anchorB: { x: 0, y: 0.8, z: 0 },
      axisA: { x: 1, y: 0, z: 0 },
    });
    world.createGearJoint(hinge, slider, { id: 12, ratio });

    const c0 = hinge.getJointAngle() + ratio * slider.getJointTranslation();
    ctx.setMeta("hinge", hinge);
    ctx.setMeta("slider", slider);
    ctx.setMeta("ratio", ratio);
    ctx.setMeta("c0", c0);
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const hinge = ctx.getMeta<HingeJoint>("hinge");
    const slider = ctx.getMeta<SliderJoint>("slider");
    const ratio = ctx.getMeta<number>("ratio") ?? 2.0;
    const c0 = ctx.getMeta<number>("c0") ?? 0;

    const q = hinge ? hinge.getJointAngle() : 0;
    const x = slider ? slider.getJointTranslation() : 0;
    return {
      hingeAngleRad: q,
      sliderTranslationM: x,
      couplingError: Math.abs(q + ratio * x - c0),
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
  ): InvariantResult[] {
    const results: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];
    if (step === 80) {
      results.push({
        id: "rack-pinion-coupling",
        label: "Rack-and-pinion coupling |θ + r·x - c0|",
        passed:
          (measurements.hingeAngleRad ?? 0) > 2.0 &&
          (measurements.sliderTranslationM ?? 0) < -1.0 &&
          (measurements.couplingError ?? 9) < 0.1,
        step,
        observed: measurements.couplingError ?? 9,
        expected: "< 0.10 (θ > 2.0 rad, x < -1.0 m)",
        bodyId: 4,
      });
    }
    return results;
  },
};
