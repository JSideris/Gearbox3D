import { BODY_TYPES, SHAPES } from "../../../typescript/src/constants.js";
import { checkAllBodiesFinite, quatFromAxisAngle } from "./metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "./types.js";

const DEFAULT_PARAMS = {
  sliderShape: "box",
  launchSpeed: 5.0,
  sFriction: 0.0,
  kFriction: 0.0,
  seamCount: 8,
} as const;

export const triangleSeamTraversalScenario: ScenarioDefinition = {
  id: "triangle-seam-traversal",
  revision: 1,
  title: "Triangle Seam Traversal",
  summary:
    "Box, sphere, or capsule sliding cleanly across a coplanar multi-triangle mesh floor without ghost-edge vertical bounces or lateral snags.",
  category: "collision",
  tags: ["triangle-mesh", "internal-edges", "collision", "seams", "canonical"],
  learningObjective:
    "Verify smooth coplanar internal-edge traversal across a triangulated surface without ghost collisions.",
  requiredCapabilities: ["rigid-body-3d", "shape-triangle-mesh"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "sliderShape",
      label: "Slider shape",
      type: "enum",
      default: DEFAULT_PARAMS.sliderShape,
      options: [
        { value: "box", label: "Box" },
        { value: "sphere", label: "Sphere" },
        { value: "capsule", label: "Capsule" },
      ],
    },
    {
      key: "launchSpeed",
      label: "Launch speed +X",
      type: "number",
      unit: "m/s",
      default: DEFAULT_PARAMS.launchSpeed,
      min: 1.0,
      max: 12.0,
      step: 0.5,
    },
    {
      key: "sFriction",
      label: "Static friction",
      type: "number",
      default: DEFAULT_PARAMS.sFriction,
      min: 0,
      max: 1.0,
      step: 0.05,
    },
    {
      key: "kFriction",
      label: "Kinetic friction",
      type: "number",
      default: DEFAULT_PARAMS.kFriction,
      min: 0,
      max: 1.0,
      step: 0.05,
    },
    {
      key: "seamCount",
      label: "Grid columns (seams)",
      type: "number",
      unit: "count",
      default: DEFAULT_PARAMS.seamCount,
      min: 2,
      max: 24,
      step: 1,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (Box Slide)",
      description:
        "Frictionless unit box traversing 8 coplanar triangle seams at 5 m/s.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 180,
      params: { ...DEFAULT_PARAMS, sliderShape: "box" },
      isReference: true,
    },
    {
      id: "sphere-roll",
      label: "Sphere Traversal",
      description: "Sphere sliding smoothly across coplanar triangle seams.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 180,
      params: { ...DEFAULT_PARAMS, sliderShape: "sphere" },
      isReference: false,
    },
    {
      id: "capsule-slide",
      label: "Capsule Traversal",
      description: "Capsule sliding smoothly across coplanar triangle seams.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 180,
      params: { ...DEFAULT_PARAMS, sliderShape: "capsule" },
      isReference: false,
    },
  ],

  camera: {
    id: "track-quarter",
    label: "Track 3/4",
    projection: "perspective",
    position: [2.0, 5.2, 11.5],
    target: [2.0, 0.5, 0],
    fov: 42,
  },
  cameraPresets: [
    {
      id: "track-quarter",
      label: "Track 3/4",
      projection: "perspective",
      position: [2.0, 5.2, 11.5],
      target: [2.0, 0.5, 0],
      fov: 42,
    },
    {
      id: "side-ortho",
      label: "Side Ortho",
      projection: "orthographic",
      position: [2.0, 1.5, 14.0],
      target: [2.0, 0.5, 0],
      orthoHeight: 6.5,
    },
  ],
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: false,
    jointAnchors: false,
    sleepingState: false,
    waterPlane: false,
  },
  sourceFiles: ["site/src/scenarios/triangle-seam-traversal.ts"],
  docLinks: [{ label: "Collision Shapes", href: "docs/?doc=shapes" }],
  relatedTests: ["site/tests/phase2-headless.test.mjs"],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const sliderShape = String(params.sliderShape ?? "box");
    const launchSpeed = Number(params.launchSpeed ?? 5.0);
    const sFriction = Number(params.sFriction ?? 0.0);
    const kFriction = Number(params.kFriction ?? 0.0);
    const seamCount = Math.max(2, Math.round(Number(params.seamCount ?? 8)));

    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    // Coplanar TRIANGLE_MESH floor: x in [-6, 10], z in [-3, 3], seamCount x 2 quads
    const cols = seamCount + 1;
    const rows = 3; // 2 quad rows along Z -> 4 * seamCount triangles
    const minX = -6.0;
    const maxX = 10.0;
    const minZ = -3.0;
    const maxZ = 3.0;
    const vertices: number[] = [];
    for (let r = 0; r < rows; r++) {
      const z = minZ + ((maxZ - minZ) * r) / (rows - 1);
      for (let c = 0; c < cols; c++) {
        const x = minX + ((maxX - minX) * c) / (cols - 1);
        vertices.push(x, 0, z);
      }
    }
    const indices: number[] = [];
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const i00 = r * cols + c;
        const i10 = r * cols + (c + 1);
        const i01 = (r + 1) * cols + c;
        const i11 = (r + 1) * cols + (c + 1);
        // Winding gives +Y upward normal
        indices.push(i00, i01, i10, i10, i01, i11);
      }
    }

    const meshHandle = world.createTriangleMeshShape(vertices, indices);
    world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 0,
      y: 0,
      z: 0,
      shape: SHAPES.TRIANGLE_MESH,
      shapeHandle: meshHandle,
      restitution: 0.0,
      sFriction,
      kFriction,
    });
    ctx.registerVisual({
      bodyId: 1,
      shape: "mesh",
      colorHex: 0xd0d4dc,
    });

    // Dynamic slider (id: 10)
    let restY = 0.5;
    if (sliderShape === "sphere") {
      restY = 0.5;
      world.createBody({
        id: 10,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        x: -4.5,
        y: restY,
        z: 0,
        vx: launchSpeed,
        shape: SHAPES.SPHERE,
        radius: 0.5,
        density: 1.0,
        restitution: 0.0,
        sFriction,
        kFriction,
        canSleep: false,
      });
      ctx.registerVisual({
        bodyId: 10,
        shape: "sphere",
        radius: 0.5,
        colorIndex: 0,
      });
    } else if (sliderShape === "capsule") {
      restY = 0.35;
      const [qx, qy, qz, qw] = quatFromAxisAngle(1, 0, 0, Math.PI * 0.5);
      world.createBody({
        id: 10,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        x: -4.5,
        y: restY,
        z: 0,
        qx,
        qy,
        qz,
        qw,
        vx: launchSpeed,
        shape: SHAPES.CAPSULE,
        radius: 0.35,
        halfHeight: 0.45,
        density: 1.0,
        restitution: 0.0,
        sFriction,
        kFriction,
        canSleep: false,
      });
      ctx.registerVisual({
        bodyId: 10,
        shape: "capsule",
        radius: 0.35,
        halfHeight: 0.45,
        colorIndex: 0,
      });
    } else {
      restY = 0.5;
      world.createBody({
        id: 10,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        x: -4.5,
        y: restY,
        z: 0,
        vx: launchSpeed,
        shape: SHAPES.BOX,
        width: 1.0,
        height: 1.0,
        depth: 1.0,
        density: 1.0,
        restitution: 0.0,
        sFriction,
        kFriction,
        canSleep: false,
      });
      ctx.registerVisual({
        bodyId: 10,
        shape: "box",
        size: [1, 1, 1],
        colorIndex: 0,
      });
    }

    ctx.setMeta("restY", restY);
    ctx.setMeta("maxAbsVyMps", 0);
    ctx.setMeta("maxYDeviationM", 0);
    ctx.setMeta("maxAbsZM", 0);
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const slider = ctx.world.getBodyById(10);
    const restY = ctx.getMeta<number>("restY") ?? 0.5;

    const sliderX = slider ? slider.x : 0;
    const sliderY = slider ? slider.y : 0;
    const sliderZ = slider ? slider.z : 0;
    const sliderVx = slider ? slider.vx : 0;
    const sliderVy = slider ? slider.vy : 0;

    // Only track seam roughness while slider is on the mesh span (x <= 9.5)
    let maxAbsVyMps = ctx.getMeta<number>("maxAbsVyMps") ?? 0;
    let maxYDeviationM = ctx.getMeta<number>("maxYDeviationM") ?? 0;
    let maxAbsZM = ctx.getMeta<number>("maxAbsZM") ?? 0;

    if (slider && slider.x >= -5.5 && slider.x <= 9.2) {
      maxAbsVyMps = Math.max(maxAbsVyMps, Math.abs(slider.vy));
      maxYDeviationM = Math.max(maxYDeviationM, Math.abs(slider.y - restY));
      maxAbsZM = Math.max(maxAbsZM, Math.abs(slider.z));
      ctx.setMeta("maxAbsVyMps", maxAbsVyMps);
      ctx.setMeta("maxYDeviationM", maxYDeviationM);
      ctx.setMeta("maxAbsZM", maxAbsZM);
    }

    return {
      sliderX,
      sliderY,
      sliderZ,
      sliderVx,
      sliderVy,
      maxAbsVyMps,
      maxYDeviationM,
      maxAbsZM,
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
  ): InvariantResult[] {
    const results: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];

    if (step === 180) {
      const yDev = measurements.maxYDeviationM ?? 0;
      const zDev = measurements.maxAbsZM ?? 0;
      const xPos = measurements.sliderX ?? -4.5;

      results.push({
        id: "seam-y-deviation",
        label: "Max vertical seam deviation (|y - y_rest|)",
        passed: yDev < 0.08,
        step,
        observed: yDev,
        expected: "< 0.08 m",
        unit: "m",
        bodyId: yDev >= 0.08 ? 10 : undefined,
      });

      results.push({
        id: "seam-z-snag",
        label: "Max lateral snag deviation (|z|)",
        passed: zDev < 0.05,
        step,
        observed: zDev,
        expected: "< 0.05 m",
        unit: "m",
        bodyId: zDev >= 0.05 ? 10 : undefined,
      });

      results.push({
        id: "forward-progress",
        label: "Forward traversal progress (x)",
        passed: xPos > 3.0,
        step,
        observed: xPos,
        expected: "> 3.0 m",
        unit: "m",
        bodyId: xPos <= 3.0 ? 10 : undefined,
      });
    }

    return results;
  },
};
