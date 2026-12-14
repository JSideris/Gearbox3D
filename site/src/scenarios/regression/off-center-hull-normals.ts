import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite } from "../metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "../types.js";

const DEFAULT_PARAMS = {
  sphereStartX: 1.65,
  sphereRadius: 0.5,
  hullOffsetX: 3.0,
} as const;

export const offCenterHullNormalsScenario: ScenarioDefinition = {
  id: "off-center-hull-normals",
  revision: 1,
  title: "Off-Center Hull Normals",
  summary:
    "EPA normal orientation on an off-origin ConvexHull: a sphere overlapping the left face at x = 2 m must be pushed outward (-X), never sucked inside the hull.",
  category: "collision",
  tags: ["regression", "convex-hull", "epa", "gjk", "normals"],
  learningObjective:
    "Verify that EPA preserves true geometric separation normals even when body center-to-center vectors point opposite to the outward face normal.",
  failureSignature:
    "A center-to-center flip heuristic inverts the EPA normal to +X (since sphere center 1.65 > hull body origin 0), pulling the sphere inside x in [2, 4].",
  requiredCapabilities: ["rigid-body-3d", "shape-convex-hull"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "sphereStartX",
      label: "Sphere initial X",
      type: "number",
      unit: "m",
      default: DEFAULT_PARAMS.sphereStartX,
      min: 1.5,
      max: 1.9,
      step: 0.05,
    },
    {
      key: "sphereRadius",
      label: "Sphere radius",
      type: "number",
      unit: "m",
      default: DEFAULT_PARAMS.sphereRadius,
      min: 0.25,
      max: 0.8,
      step: 0.05,
    },
    {
      key: "hullOffsetX",
      label: "Hull vertex center X",
      type: "number",
      unit: "m",
      default: DEFAULT_PARAMS.hullOffsetX,
      min: 2.0,
      max: 5.0,
      step: 0.5,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (0.15 m Left Overlap)",
      description:
        "Matches EpaNormalOrientationOffCenterConvexHullDoesNotInvert: hull vertices in x=[2,4], body origin at 0, sphere at x=1.65.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 30,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "deep-overlap",
      label: "Deep Overlap (0.30 m)",
      description: "Starts sphere deeper into the off-center hull face.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 45,
      params: { sphereStartX: 1.8, sphereRadius: 0.5, hullOffsetX: 3.0 },
      isReference: false,
    },
  ],

  camera: {
    id: "front",
    label: "Front View",
    projection: "perspective",
    position: [2.2, 2.2, 6.2],
    target: [2.2, 0, 0],
    fov: 42,
  },
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: true,
    jointAnchors: false,
    sleepingState: false,
    waterPlane: false,
  },
  sourceFiles: ["site/src/scenarios/regression/off-center-hull-normals.ts"],
  docLinks: [{ label: "GJK/EPA Narrowphase", href: "docs/?doc=shapes" }],
  relatedTests: [
    "cpp/tests/phase_a_narrowphase_tests.cpp::EpaNormalOrientationOffCenterConvexHullDoesNotInvert",
  ],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const sphereStartX = Number(params.sphereStartX ?? 1.65);
    const sphereRadius = Number(params.sphereRadius ?? 0.5);
    const hullOffsetX = Number(params.hullOffsetX ?? 3.0);

    world.setTimeStep(ctx.dt);
    world.setGravity(0, 0, 0);

    const minX = hullOffsetX - 1.0;
    const maxX = hullOffsetX + 1.0;
    const shiftedBoxVerts = [
      minX, -0.5, -0.5,
      maxX, -0.5, -0.5,
      maxX, 0.5, -0.5,
      minX, 0.5, -0.5,
      minX, -0.5, 0.5,
      maxX, -0.5, 0.5,
      maxX, 0.5, 0.5,
      minX, 0.5, 0.5,
    ];
    const hullHandle = world.createConvexHullShape(shiftedBoxVerts);

    world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 0,
      y: 0,
      z: 0,
      shape: SHAPES.CONVEX_HULL,
      shapeHandle: hullHandle,
      restitution: 0.0,
    });
    ctx.registerVisual({
      bodyId: 1,
      shape: "hull",
      colorIndex: 1,
    });

    world.createBody({
      id: 2,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: sphereStartX,
      y: 0,
      z: 0,
      shape: SHAPES.SPHERE,
      radius: sphereRadius,
      density: 1.0,
      restitution: 0.0,
      canSleep: false,
    });
    ctx.registerVisual({
      bodyId: 2,
      shape: "sphere",
      radius: sphereRadius,
      colorIndex: 0,
    });

    ctx.setMeta("leftFaceX", minX);
    ctx.setMeta("sphereRadius", sphereRadius);
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const sphere = ctx.world.getBodyById(2);
    const leftFaceX = ctx.getMeta<number>("leftFaceX") ?? 2.0;
    const radius = ctx.getMeta<number>("sphereRadius") ?? 0.5;
    const x = sphere ? sphere.x : 0;
    return {
      sphereX: x,
      sphereVx: sphere ? sphere.vx : 0,
      targetMaxX: leftFaceX - radius,
      penetrationM: Math.max(0, x + radius - leftFaceX),
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
  ): InvariantResult[] {
    const results: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];
    if (step === 15 || step === 30) {
      const x = measurements.sphereX ?? 0;
      const limit = (ctx.getMeta<number>("leftFaceX") ?? 2.0) - (ctx.getMeta<number>("sphereRadius") ?? 0.5) + 0.05;
      results.push({
        id: "sphere-pushed-outward",
        label: "Sphere pushed outward past off-center hull face",
        passed: x <= limit,
        step,
        observed: x,
        expected: `<= ${limit.toFixed(2)} m`,
        unit: "m",
        bodyId: 2,
      });
    }
    return results;
  },
};
