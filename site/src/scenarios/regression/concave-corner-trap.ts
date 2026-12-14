import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite } from "../metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "../types.js";

const DEFAULT_PARAMS = {
  pushForceN: 10.0,
  initialVx: 4.0,
  friction: 0.1,
} as const;

export const concaveCornerTrapScenario: ScenarioDefinition = {
  id: "concave-corner-trap",
  revision: 1,
  title: "Concave Corner Trap",
  summary:
    "Multi-manifold TriangleMesh concave L-corner: a box driven hard into a floor+wall junction must be stopped simultaneously by both orthogonal normals.",
  category: "collision",
  tags: ["regression", "triangle-mesh", "multi-manifold", "concave", "narrowphase"],
  learningObjective:
    "Verify that a single concave TriangleMesh emits independent floor (+Y) and wall (-X) contact manifolds without averaging or cancelling normals.",
  failureSignature:
    "Averaging floor and wall triangle normals into one diagonal contact lets the box tunnel past the x = 2 m wall or pop upward off the y = 0 m floor.",
  requiredCapabilities: ["rigid-body-3d", "shape-triangle-mesh"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "pushForceN",
      label: "Drive force (+X)",
      type: "number",
      unit: "N",
      default: DEFAULT_PARAMS.pushForceN,
      min: 0,
      max: 40,
      step: 1,
    },
    {
      key: "initialVx",
      label: "Initial velocity X",
      type: "number",
      unit: "m/s",
      default: DEFAULT_PARAMS.initialVx,
      min: 0,
      max: 12,
      step: 0.5,
    },
    {
      key: "friction",
      label: "Surface friction",
      type: "number",
      default: DEFAULT_PARAMS.friction,
      min: 0,
      max: 1,
      step: 0.05,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (C++ Corner Push)",
      description:
        "Matches MultiManifoldConcaveCornerFloorAndWall: box pushed at 10 N into L-shaped mesh corner.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 90,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "high-thrust",
      label: "High Thrust (30 N)",
      description: "Stronger drive force into the concave corner seam.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 120,
      params: { pushForceN: 30.0, initialVx: 6.0, friction: 0.05 },
      isReference: false,
    },
  ],

  camera: {
    id: "corner-34",
    label: "Corner 3/4",
    projection: "perspective",
    position: [-2.8, 3.6, 6.2],
    target: [0.8, 1.0, 0],
    fov: 44,
  },
  cameraPresets: [
    {
      id: "corner-34",
      label: "Corner 3/4",
      projection: "perspective",
      position: [-2.8, 3.6, 6.2],
      target: [0.8, 1.0, 0],
      fov: 44,
    },
    {
      id: "side-profile",
      label: "Side Profile",
      projection: "orthographic",
      position: [0.5, 1.6, 8],
      target: [0.5, 1.2, 0],
      orthoHeight: 5.5,
    },
  ],
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: false,
    jointAnchors: false,
    sleepingState: false,
    waterPlane: false,
  },
  sourceFiles: ["site/src/scenarios/regression/concave-corner-trap.ts"],
  docLinks: [{ label: "Narrowphase & Concave Meshes", href: "docs/?doc=collisions" }],
  relatedTests: [
    "cpp/tests/phase_a_narrowphase_tests.cpp::MultiManifoldConcaveCornerFloorAndWall",
  ],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const pushForceN = Number(params.pushForceN ?? 10.0);
    const initialVx = Number(params.initialVx ?? 4.0);
    const friction = Number(params.friction ?? 0.1);

    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    // Single L-shaped TriangleMesh: floor y=0 (x in [-4,2]) + wall x=2 (y in [0,4])
    const verts = [
      -4, 0, -4,
      2, 0, -4,
      2, 0, 4,
      -4, 0, 4,
      2, 4, -4,
      2, 4, 4,
    ];
    const idx = [
      0, 2, 1, 0, 3, 2, // Floor (+Y normal)
      1, 2, 5, 1, 5, 4, // Wall (-X normal)
    ];
    const meshHandle = world.createTriangleMeshShape(verts, idx);
    world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      shape: SHAPES.TRIANGLE_MESH,
      shapeHandle: meshHandle,
      restitution: 0.0,
      sFriction: friction,
      kFriction: friction,
    });
    ctx.registerVisual({
      bodyId: 1,
      shape: "mesh",
      colorHex: 0x3b4252,
    });

    world.createBody({
      id: 2,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: 0.8,
      y: 0.55,
      z: 0,
      vx: initialVx,
      vy: -2.0,
      shape: SHAPES.BOX,
      hx: 0.5,
      hy: 0.5,
      hz: 0.5,
      density: 1.0,
      restitution: 0.0,
      sFriction: friction,
      kFriction: friction,
      canSleep: false,
    });
    ctx.registerVisual({
      bodyId: 2,
      shape: "box",
      size: [1, 1, 1],
      colorIndex: 0,
    });

    // Apply continuous horizontal drive force across steps 0..179
    for (let s = 0; s < 180; s++) {
      ctx.scheduleScenarioAction({
        step: s,
        type: "applyPush",
        payload: { fx: pushForceN },
      });
    }
    ctx.setMeta("maxX", 0.8);
  },

  applyAction(ctx, action): void {
    if (action.type === "applyPush") {
      const box = ctx.world.getBodyById(2);
      if (box) {
        box.applyForce(Number(action.payload.fx ?? 10), 0, 0);
      }
    }
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const box = ctx.world.getBodyById(2);
    const x = box ? box.x : 0;
    const y = box ? box.y : 0;
    const vx = box ? box.vx : 0;
    const maxX = Math.max(ctx.getMeta<number>("maxX") ?? x, x);
    ctx.setMeta("maxX", maxX);
    return {
      boxX: x,
      boxY: y,
      boxVx: vx,
      maxX,
      wallGapM: 2.0 - (x + 0.5),
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
  ): InvariantResult[] {
    const results: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];
    if (step === 90) {
      const x = measurements.boxX ?? 0;
      const y = measurements.boxY ?? 0;
      results.push({
        id: "corner-floor-y",
        label: "Box rests on concave corner floor",
        passed: y > 0.45 && y < 0.65,
        step,
        observed: y,
        expected: "y in (0.45, 0.65) m",
        unit: "m",
        bodyId: 2,
      });
      results.push({
        id: "corner-wall-x",
        label: "Box stopped by concave corner wall",
        passed: x > 1.35 && x < 1.56,
        step,
        observed: x,
        expected: "x in (1.35, 1.56) m",
        unit: "m",
        bodyId: 2,
      });
    }
    return results;
  },
};
