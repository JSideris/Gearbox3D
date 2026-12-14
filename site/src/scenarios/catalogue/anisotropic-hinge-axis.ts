import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite, quatFromAxisAngle } from "../metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "../types.js";

function rotateVec(
  q: { x: number; y: number; z: number; w: number },
  v: { x: number; y: number; z: number },
) {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
}

const DEFAULT_PARAMS = {
  offAxisTorqueNm: 4.0,
} as const;

export const anisotropicHingeAxisScenario: ScenarioDefinition = {
  id: "anisotropic-hinge-axis",
  revision: 1,
  title: "Anisotropic Coupled Hinge Axis",
  summary:
    "Elongated rotated rod on a vertical hinge subjected to strong off-axis torque: the coupled 2×2 angular constraint keeps hinge axis alignment > 0.99.",
  category: "machinery",
  tags: ["hinge", "anisotropic", "coupled-2x2", "joints", "torque"],
  learningObjective:
    "Verify that coupled 2×2 angular projection eliminates cross-axis wobble on elongated bodies with strong off-diagonal world inverse inertia.",
  failureSignature:
    "Decoupled 1D hinge projections oscillate or drift out of plane (axisDot < 0.99) when off-axis torque excites anisotropic inertia coupling.",
  requiredCapabilities: ["rigid-body-3d", "joints-hinge"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "offAxisTorqueNm",
      label: "Off-axis torque",
      type: "number",
      unit: "N·m",
      default: DEFAULT_PARAMS.offAxisTorqueNm,
      min: 0,
      max: 12,
      step: 0.5,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (4 N·m Off-Axis Torque)",
      description:
        "Matches HingeAnisotropicCoupled2x2AxisAlignment across 120 steps.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 120,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "extreme-torque",
      label: "Extreme Torque (10 N·m)",
      description: "Stronger off-axis twist load on the elongated arm.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 120,
      params: { offAxisTorqueNm: 10.0 },
      isReference: false,
    },
  ],

  camera: {
    id: "front",
    label: "Hinge 3/4",
    projection: "perspective",
    position: [2.8, 4.4, 6.2],
    target: [0.8, 2.0, 0],
    fov: 44,
  },
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: true,
    jointAnchors: true,
    sleepingState: false,
    waterPlane: false,
  },
  sourceFiles: ["site/src/scenarios/catalogue/anisotropic-hinge-axis.ts"],
  docLinks: [{ label: "Coupled 2×2 Hinge Solver", href: "docs/?doc=joints" }],
  relatedTests: [
    "cpp/tests/phase_c_joints_and_simd_perf_tests.cpp::HingeAnisotropicCoupled2x2AxisAlignment",
  ],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const torque = Number(params.offAxisTorqueNm ?? 4.0);

    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    const anchor = world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 0,
      y: 2.0,
      z: 0,
      shape: SHAPES.BOX,
      width: 0.4,
      height: 0.4,
      depth: 0.4,
      categoryBits: 0x1,
      maskBits: 0x0,
    });
    const [qx, qy, qz, qw] = quatFromAxisAngle(0, 1, 0, 0.6);
    const rod = world.createBody({
      id: 2,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: 1.5,
      y: 2.0,
      z: 0,
      qx,
      qy,
      qz,
      qw,
      shape: SHAPES.BOX,
      width: 3.0,
      height: 0.18,
      depth: 0.18,
      density: 1.0,
      canSleep: false,
      categoryBits: 0x2,
      maskBits: 0x0,
    });

    ctx.registerVisual({ bodyId: 1, shape: "box", size: [0.4, 0.4, 0.4], colorIndex: 1 });
    ctx.registerVisual({ bodyId: 2, shape: "box", size: [3.0, 0.18, 0.18], colorIndex: 0 });

    const localB = rod.worldToLocal({ x: 0, y: 2.0, z: 0 });
    const localAxisB = rod.worldDirectionToLocal({ x: 0, y: 1, z: 0 });
    world.createHingeJoint(anchor, rod, {
      id: 10,
      anchorA: { x: 0, y: 0, z: 0 },
      anchorB: localB,
      axisA: { x: 0, y: 1, z: 0 },
      axisB: localAxisB,
    });

    for (let s = 0; s < 120; s++) {
      ctx.scheduleScenarioAction({
        step: s,
        type: "offAxisTorque",
        payload: { tx: torque, tz: -torque * 0.875 },
      });
    }

    ctx.setMeta("localAxisB", localAxisB);
    ctx.setMeta("minAxisDot", 1.0);
  },

  applyAction(ctx, action): void {
    if (action.type === "offAxisTorque") {
      ctx.world
        .getBodyById(2)
        ?.applyTorque(
          Number(action.payload.tx ?? 4),
          0,
          Number(action.payload.tz ?? -3.5),
        );
    }
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const rod = ctx.world.getBodyById(2);
    const localAxisB = ctx.getMeta<{ x: number; y: number; z: number }>(
      "localAxisB",
    ) ?? { x: 0, y: 1, z: 0 };
    let dot = 1;
    if (rod) {
      const worldAxisB = rotateVec(rod.orientation, localAxisB);
      const len = Math.hypot(worldAxisB.x, worldAxisB.y, worldAxisB.z) || 1;
      dot = worldAxisB.y / len;
    }
    const minDot = Math.min(ctx.getMeta<number>("minAxisDot") ?? 1, dot);
    ctx.setMeta("minAxisDot", minDot);
    return {
      axisAlignmentDot: dot,
      minAxisAlignmentDot: minDot,
      rodWy: rod ? rod.wy : 0,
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
        id: "hinge-axis-alignment",
        label: "Minimum hinge axis alignment dot",
        passed: (measurements.minAxisAlignmentDot ?? 0) > 0.99,
        step,
        observed: measurements.minAxisAlignmentDot ?? 0,
        expected: "> 0.99",
        bodyId: 2,
      });
    }
    return results;
  },
};
