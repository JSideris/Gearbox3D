import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite, quatFromAxisAngle } from "../metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "../types.js";

const DEFAULT_PARAMS = {
  waterDensity: 1000,
  bodyDensity: 500,
  tiltDeg: 45,
} as const;

export const tiltedCylinderSubmersionScenario: ScenarioDefinition = {
  id: "tilted-cylinder-submersion",
  revision: 1,
  title: "Tilted Cylinder & Capsule Submersion",
  summary:
    "Exact analytical buoyancy integration for horizontal, upright, and 45°-tilted cylinders and capsules against a flat water plane.",
  category: "buoyancy",
  tags: ["regression", "buoyancy", "cylinder", "capsule", "submersion"],
  learningObjective:
    "Verify exact circular-segment & Gauss-Legendre submersion volume, fraction, and center of buoyancy (COB) for curved primitives.",
  failureSignature:
    "AABB or sample-grid approximations misplace the horizontal cylinder COB away from -4R/(3π) and overestimate draft on tilted cylinders/capsules.",
  requiredCapabilities: ["rigid-body-3d", "buoyancy"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "waterDensity",
      label: "Water density",
      type: "number",
      unit: "kg/m^3",
      default: DEFAULT_PARAMS.waterDensity,
      min: 500,
      max: 2000,
      step: 50,
    },
    {
      key: "bodyDensity",
      label: "Body density",
      type: "number",
      unit: "kg/m^3",
      default: DEFAULT_PARAMS.bodyDensity,
      min: 200,
      max: 900,
      step: 50,
    },
    {
      key: "tiltDeg",
      label: "Tilted cylinder angle",
      type: "number",
      unit: "deg",
      default: DEFAULT_PARAMS.tiltDeg,
      min: 0,
      max: 90,
      step: 5,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (Exact Analytical Integrals)",
      description:
        "Matches CylinderExactHorizontalVerticalAndTiltedSubmersion and CapsuleExactHorizontalVerticalTiltedAndSphereLimit.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 60,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "heavy-draft",
      label: "Heavy Draft (800 kg/m³)",
      description: "Deeper submersion fraction with heavier hulls.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 120,
      params: { waterDensity: 1000, bodyDensity: 800, tiltDeg: 35 },
      isReference: false,
    },
  ],

  camera: {
    id: "waterline",
    label: "Waterline Overview",
    projection: "perspective",
    position: [0, 3.6, 12.5],
    target: [0, 0, 0],
    fov: 44,
  },
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: false,
    jointAnchors: false,
    sleepingState: false,
    waterPlane: true,
  },
  sourceFiles: ["site/src/scenarios/regression/tilted-cylinder-submersion.ts"],
  docLinks: [{ label: "3D Buoyancy & Submersion", href: "docs/?doc=fluids" }],
  relatedTests: [
    "cpp/tests/phase_d_fluids_fidelity_tests.cpp::CylinderExactHorizontalVerticalAndTiltedSubmersion",
    "cpp/tests/phase_d_fluids_fidelity_tests.cpp::CapsuleExactHorizontalVerticalTiltedAndSphereLimit",
  ],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const waterDensity = Number(params.waterDensity ?? 1000);
    const bodyDensity = Number(params.bodyDensity ?? 500);
    const tiltRad = (Number(params.tiltDeg ?? 45) * Math.PI) / 180;

    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setWater({
      surfacePoint: { x: 0, y: 0, z: 0 },
      normal: { x: 0, y: 1, z: 0 },
      density: waterDensity,
      drag: true,
    });

    const [hqx, hqy, hqz, hqw] = quatFromAxisAngle(0, 0, 1, Math.PI * 0.5);
    const [tqx, tqy, tqz, tqw] = quatFromAxisAngle(0, 0, 1, tiltRad);

    // 1. Horizontal cylinder half-submerged at y=0 (R=0.8, hh=1.4 -> COB y = -4R/(3pi))
    const hCyl = world.createBody({
      id: 10,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: -4.5,
      y: 0,
      z: 0,
      qx: hqx,
      qy: hqy,
      qz: hqz,
      qw: hqw,
      shape: SHAPES.CYLINDER,
      radius: 0.8,
      halfHeight: 1.4,
      density: bodyDensity,
      canSleep: false,
    });
    hCyl.setBuoyancy({ linearDrag: 2.0, angularDrag: 2.0 });
    ctx.registerVisual({ bodyId: 10, shape: "cylinder", radius: 0.8, halfHeight: 1.4, colorIndex: 0 });

    // 2. Upright cylinder at y=0.5 (R=0.7, hh=1.5 -> submerged height 1.0 -> fraction = 1/3, COB y = -0.5)
    const vCyl = world.createBody({
      id: 11,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: -1.5,
      y: 0.5,
      z: 0,
      shape: SHAPES.CYLINDER,
      radius: 0.7,
      halfHeight: 1.5,
      density: bodyDensity,
      canSleep: false,
    });
    vCyl.setBuoyancy({ linearDrag: 2.0, angularDrag: 2.0 });
    ctx.registerVisual({ bodyId: 11, shape: "cylinder", radius: 0.7, halfHeight: 1.5, colorIndex: 1 });

    // 3. 45-deg tilted cylinder at y=0 (exact symmetry => fraction = 0.5)
    const tCyl = world.createBody({
      id: 12,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: 1.8,
      y: 0,
      z: 0,
      qx: tqx,
      qy: tqy,
      qz: tqz,
      qw: tqw,
      shape: SHAPES.CYLINDER,
      radius: 0.7,
      halfHeight: 1.4,
      density: bodyDensity,
      canSleep: false,
    });
    tCyl.setBuoyancy({ linearDrag: 2.0, angularDrag: 2.0 });
    ctx.registerVisual({ bodyId: 12, shape: "cylinder", radius: 0.7, halfHeight: 1.4, colorIndex: 2 });

    // 4. Horizontal capsule half-submerged at y=0 (R=0.5, hh=1.0)
    const hCap = world.createBody({
      id: 13,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: 5.0,
      y: 0,
      z: 0,
      qx: hqx,
      qy: hqy,
      qz: hqz,
      qw: hqw,
      shape: SHAPES.CAPSULE,
      radius: 0.5,
      halfHeight: 1.0,
      density: bodyDensity,
      canSleep: false,
    });
    hCap.setBuoyancy({ linearDrag: 2.0, angularDrag: 2.0 });
    ctx.registerVisual({ bodyId: 13, shape: "capsule", radius: 0.5, halfHeight: 1.0, colorIndex: 0 });

    // Capture exact step-0 analytical submersion metrics before motion begins
    const sHCyl = hCyl.submersion;
    const sVCyl = vCyl.submersion;
    const sTCyl = tCyl.submersion;
    const sHCap = hCap.submersion;

    const expHCylCbY = -(4 * 0.8) / (3 * Math.PI);
    const expVCylFrac = 1.0 / 3.0;
    const expVCylCbY = -0.5;

    const rCap = 0.5;
    const hhCap = 1.0;
    const cylVol = Math.PI * rCap * rCap * (2 * hhCap);
    const sphVol = (4 / 3) * Math.PI * rCap * rCap * rCap;
    const vHalf = 0.5 * (cylVol + sphVol);
    const mCyl = -(2 / 3) * rCap * rCap * rCap * (2 * hhCap);
    const mSph = 0.5 * sphVol * (-0.375 * rCap);
    const expCapCbY = (mCyl + mSph) / vHalf;

    ctx.setMeta("step0Errors", {
      hCylCobErr: Math.abs((sHCyl.center?.y ?? 0) - expHCylCbY),
      hCylFracErr: Math.abs(sHCyl.fraction - 0.5),
      vCylFracErr: Math.abs(sVCyl.fraction - expVCylFrac),
      vCylCobErr: Math.abs((sVCyl.center?.y ?? 0) - expVCylCbY),
      tCylFracErr: Math.abs(sTCyl.fraction - 0.5),
      hCapCobErr: Math.abs((sHCap.center?.y ?? 0) - expCapCbY),
      hCapFracErr: Math.abs(sHCap.fraction - 0.5),
    });
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const err0 = ctx.getMeta<Record<string, number>>("step0Errors") ?? {};
    const hCyl = ctx.world.getBodyById(10);
    const tCyl = ctx.world.getBodyById(12);
    const hCap = ctx.world.getBodyById(13);
    const maxAnalyticalErr = Math.max(
      err0.hCylCobErr ?? 0,
      err0.hCylFracErr ?? 0,
      err0.vCylFracErr ?? 0,
      err0.vCylCobErr ?? 0,
      err0.tCylFracErr ?? 0,
      err0.hCapCobErr ?? 0,
      err0.hCapFracErr ?? 0,
    );
    return {
      maxAnalyticalErr,
      hCylCobErr: err0.hCylCobErr ?? 0,
      tCylFracErr: err0.tCylFracErr ?? 0,
      hCapCobErr: err0.hCapCobErr ?? 0,
      hCylSubFraction: hCyl ? hCyl.submersion.fraction : 0,
      tCylSubFraction: tCyl ? tCyl.submersion.fraction : 0,
      hCapSubFraction: hCap ? hCap.submersion.fraction : 0,
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
  ): InvariantResult[] {
    const results: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];
    if (step === 0 || step === 60) {
      results.push({
        id: "analytical-submersion-accuracy",
        label: "Max cylinder/capsule analytical COB & fraction error",
        passed: (measurements.maxAnalyticalErr ?? 1) < 0.02,
        step,
        observed: measurements.maxAnalyticalErr ?? 1,
        expected: "< 0.02",
        bodyId: 10,
      });
    }
    return results;
  },
};
