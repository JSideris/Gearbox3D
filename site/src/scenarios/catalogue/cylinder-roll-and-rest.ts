import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite, quatFromAxisAngle } from "../metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "../types.js";

const DEFAULT_PARAMS = {
  rollSpeed: 3.5,
  radius: 0.6,
  halfHeight: 0.7,
} as const;

export const cylinderRollAndRestScenario: ScenarioDefinition = {
  id: "cylinder-roll-and-rest",
  revision: 1,
  title: "Analytical Cylinder Roll & Rest",
  summary:
    "Exact analytical Cylinder-Plane narrowphase: a rolling cylinder maintains constant center height without polygon-facet chatter beside a flat-cap upright resting cylinder.",
  category: "collision",
  tags: ["cylinder", "analytical", "narrowphase", "rolling"],
  learningObjective:
    "Verify smooth analytical cylinder rolling (vertical bounce < 0.01 m) and stable upright flat-cap contact manifolds.",
  failureSignature:
    "Tessellating the cylinder into polygon facets produces vertical height ripple > 0.01 m while rolling or tilts an upright cylinder.",
  requiredCapabilities: ["rigid-body-3d"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "rollSpeed",
      label: "Initial roll speed",
      type: "number",
      unit: "m/s",
      default: DEFAULT_PARAMS.rollSpeed,
      min: 0.5,
      max: 8.0,
      step: 0.5,
    },
    {
      key: "radius",
      label: "Cylinder radius",
      type: "number",
      unit: "m",
      default: DEFAULT_PARAMS.radius,
      min: 0.3,
      max: 1.2,
      step: 0.1,
    },
    {
      key: "halfHeight",
      label: "Cylinder half-height",
      type: "number",
      unit: "m",
      default: DEFAULT_PARAMS.halfHeight,
      min: 0.3,
      max: 1.5,
      step: 0.1,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (Smooth Roll + Upright Cap)",
      description:
        "Matches ExactAnalyticalCylinderPlaneRollAndUprightRest across 150 steps.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 150,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "fast-roll",
      label: "Fast Roll (7 m/s)",
      description: "High-speed analytical rolling test.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 150,
      params: { rollSpeed: 7.0, radius: 0.6, halfHeight: 0.7 },
      isReference: false,
    },
  ],

  camera: {
    id: "side",
    label: "Side 3/4",
    projection: "perspective",
    position: [1.5, 3.2, 9.5],
    target: [0.5, 0.7, 0],
    fov: 42,
  },
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: true,
    jointAnchors: false,
    sleepingState: false,
    waterPlane: false,
  },
  sourceFiles: ["site/src/scenarios/catalogue/cylinder-roll-and-rest.ts"],
  docLinks: [{ label: "Analytical Primitives & Narrowphase", href: "docs/?doc=shapes" }],
  relatedTests: [
    "cpp/tests/phase_a_narrowphase_tests.cpp::ExactAnalyticalCylinderPlaneRollAndUprightRest",
  ],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const rollSpeed = Number(params.rollSpeed ?? 3.5);
    const radius = Number(params.radius ?? 0.6);
    const halfHeight = Number(params.halfHeight ?? 0.7);

    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      y: 0,
      shape: SHAPES.PLANE,
      nx: 0,
      ny: 1,
      nz: 0,
      sFriction: 0.6,
      kFriction: 0.5,
      restitution: 0.0,
    });
    ctx.registerVisual({ bodyId: 1, shape: "plane", hiddenInShowcase: true });

    // Rolling cylinder: axis along Z (rotate local +Y onto +Z by +90 deg around X)
    const [rqx, rqy, rqz, rqw] = quatFromAxisAngle(1, 0, 0, Math.PI * 0.5);
    world.createBody({
      id: 10,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: -4.0,
      y: radius,
      z: -1.5,
      qx: rqx,
      qy: rqy,
      qz: rqz,
      qw: rqw,
      vx: rollSpeed,
      wz: -rollSpeed / radius,
      shape: SHAPES.CYLINDER,
      radius,
      halfHeight,
      density: 1.0,
      sFriction: 0.6,
      kFriction: 0.5,
      restitution: 0.0,
      canSleep: false,
    });
    ctx.registerVisual({ bodyId: 10, shape: "cylinder", radius, halfHeight, colorIndex: 0 });

    // Upright flat-cap cylinder resting beside it
    world.createBody({
      id: 11,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: 0.0,
      y: halfHeight,
      z: 1.5,
      shape: SHAPES.CYLINDER,
      radius,
      halfHeight,
      density: 1.0,
      sFriction: 0.6,
      kFriction: 0.5,
      restitution: 0.0,
      canSleep: false,
    });
    ctx.registerVisual({ bodyId: 11, shape: "cylinder", radius, halfHeight, colorIndex: 1 });

    ctx.setMeta("rollMinY", radius);
    ctx.setMeta("rollMaxY", radius);
    ctx.setMeta("halfHeight", halfHeight);
  },

  measure(ctx: ScenarioContext, step: number): Record<string, number> {
    const roller = ctx.world.getBodyById(10);
    const upright = ctx.world.getBodyById(11);
    const ry = roller ? roller.y : 0;

    let minY = ctx.getMeta<number>("rollMinY") ?? ry;
    let maxY = ctx.getMeta<number>("rollMaxY") ?? ry;
    if (step >= 10) {
      if (ry < minY) minY = ry;
      if (ry > maxY) maxY = ry;
      ctx.setMeta("rollMinY", minY);
      ctx.setMeta("rollMaxY", maxY);
    }

    const uprightTilt = upright
      ? Math.abs(2 * (upright.qx * upright.qx + upright.qz * upright.qz))
      : 1;

    return {
      rollerX: roller ? roller.x : 0,
      rollerY: ry,
      rollerHeightRippleM: maxY - minY,
      uprightY: upright ? upright.y : 0,
      uprightTilt,
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
  ): InvariantResult[] {
    const results: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];
    if (step === 150) {
      const hh = ctx.getMeta<number>("halfHeight") ?? 0.7;
      results.push({
        id: "smooth-analytical-roll",
        label: "Rolling cylinder vertical height ripple",
        passed:
          (measurements.rollerHeightRippleM ?? 1) < 0.01 &&
          (measurements.rollerX ?? -4) > 3.0,
        step,
        observed: measurements.rollerHeightRippleM ?? 1,
        expected: "< 0.01 m ripple & x > 3.0 m",
        unit: "m",
        bodyId: 10,
      });
      results.push({
        id: "upright-cap-rest",
        label: "Upright cylinder rests flat on cap",
        passed:
          Math.abs((measurements.uprightY ?? 0) - hh) < 0.04 &&
          (measurements.uprightTilt ?? 1) < 0.02,
        step,
        observed: measurements.uprightTilt ?? 1,
        expected: "tilt < 0.02 & y ~ halfHeight",
        bodyId: 11,
      });
    }
    return results;
  },
};
