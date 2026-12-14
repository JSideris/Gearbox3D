import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite, quatFromAxisAngle } from "../metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "../types.js";

const DEFAULT_PARAMS = {
  speculativeMargin: 0.01,
  dropSpeed: -8.0,
  yawDeg: 20,
} as const;

export const speculativeBoxContactsScenario: ScenarioDefinition = {
  id: "speculative-box-contacts",
  revision: 1,
  title: "Speculative Box Contacts",
  summary:
    "Fast-dropping yaw-rotated boxes testing speculative contact margins (0.01 m vs 0.0 m) so face manifolds are selected cleanly before deep penetration.",
  category: "collision",
  tags: ["speculative", "box-box", "sat", "face-manifold", "narrowphase"],
  learningObjective:
    "Verify that speculative Box-Box SAT prefers multi-point face axes over collinear edge-edge axes when separated by less than speculativeMargin.",
  failureSignature:
    "Choosing a 1-point edge axis instead of a 4-point face manifold causes fast-dropping yawed boxes to tip or penetrate deeply on landing.",
  requiredCapabilities: ["rigid-body-3d"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "speculativeMargin",
      label: "Speculative margin",
      type: "number",
      unit: "m",
      default: DEFAULT_PARAMS.speculativeMargin,
      min: 0,
      max: 0.05,
      step: 0.005,
    },
    {
      key: "dropSpeed",
      label: "Initial downward speed",
      type: "number",
      unit: "m/s",
      default: DEFAULT_PARAMS.dropSpeed,
      min: -20,
      max: 0,
      step: 1,
    },
    {
      key: "yawDeg",
      label: "Upper box yaw",
      type: "number",
      unit: "deg",
      default: DEFAULT_PARAMS.yawDeg,
      min: 0,
      max: 45,
      step: 5,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (Speculative Margin 0.01 m)",
      description:
        "Matches SpeculativeBoxBoxPrefersFaceAxisOverEdgeAxis with 20° yaw and fast downward approach.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 90,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "zero-margin",
      label: "Zero Speculative Margin (0.0 m)",
      description: "Disables speculative contacts for comparison.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 90,
      params: { speculativeMargin: 0.0, dropSpeed: -10.0, yawDeg: 20 },
      isReference: false,
    },
  ],

  camera: {
    id: "front",
    label: "Front 3/4",
    projection: "perspective",
    position: [3.2, 3.0, 6.2],
    target: [0, 1.2, 0],
    fov: 42,
  },
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: false,
    jointAnchors: false,
    sleepingState: false,
    waterPlane: false,
  },
  sourceFiles: ["site/src/scenarios/catalogue/speculative-box-contacts.ts"],
  docLinks: [{ label: "Speculative Contacts & SAT", href: "docs/?doc=collisions" }],
  relatedTests: [
    "cpp/tests/phase_a_narrowphase_tests.cpp::SpeculativeBoxBoxPrefersFaceAxisOverEdgeAxis",
  ],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const margin = Number(params.speculativeMargin ?? 0.01);
    const dropSpeed = Number(params.dropSpeed ?? -8.0);
    const yawRad = (Number(params.yawDeg ?? 20) * Math.PI) / 180;

    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setSpeculativeMargin(margin);

    // Fixed base block centered at y = 0.5 (top face y = 1.0)
    world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 0,
      y: 0.5,
      z: 0,
      shape: SHAPES.BOX,
      width: 2.0,
      height: 1.0,
      depth: 2.0,
      restitution: 0.0,
      sFriction: 0.6,
      kFriction: 0.5,
    });
    ctx.registerVisual({ bodyId: 1, shape: "box", size: [2, 1, 2], colorIndex: 1 });

    // Yawed dynamic box dropping cleanly onto the fixed base
    const [qx, qy, qz, qw] = quatFromAxisAngle(0, 1, 0, yawRad);
    world.createBody({
      id: 2,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: 0,
      y: 2.2,
      z: 0,
      qx,
      qy,
      qz,
      qw,
      vy: dropSpeed,
      shape: SHAPES.BOX,
      width: 1.0,
      height: 1.0,
      depth: 1.0,
      density: 1.0,
      restitution: 0.0,
      sFriction: 0.6,
      kFriction: 0.5,
      canSleep: false,
    });
    ctx.registerVisual({ bodyId: 2, shape: "box", size: [1, 1, 1], colorIndex: 0 });
    ctx.setMeta("minBoxY", 2.2);
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const box = ctx.world.getBodyById(2);
    const y = box ? box.y : 0;
    const minY = Math.min(ctx.getMeta<number>("minBoxY") ?? y, y);
    ctx.setMeta("minBoxY", minY);
    const tilt = box ? Math.hypot(box.qx, box.qz) : 1;
    return {
      boxY: y,
      minBoxY: minY,
      maxOvershootM: Math.max(0, 1.5 - minY),
      tiltSinHalf: tilt,
      speculativeMarginM: ctx.world.getSpeculativeMargin(),
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
  ): InvariantResult[] {
    const results: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];
    if (step === 90) {
      results.push({
        id: "speculative-flat-landing",
        label: "Fast yawed box lands flat without tipping",
        passed:
          Math.abs((measurements.boxY ?? 0) - 1.5) < 0.05 &&
          (measurements.tiltSinHalf ?? 1) < 0.05,
        step,
        observed: measurements.boxY ?? 0,
        expected: "y ~ 1.5 m & tilt < 0.05",
        unit: "m",
        bodyId: 2,
      });
      results.push({
        id: "speculative-no-tunnel",
        label: "Minimum Y stays above base surface",
        passed: (measurements.minBoxY ?? 0) > 1.35,
        step,
        observed: measurements.minBoxY ?? 0,
        expected: "> 1.35 m",
        unit: "m",
        bodyId: 2,
      });
    }
    return results;
  },
};
