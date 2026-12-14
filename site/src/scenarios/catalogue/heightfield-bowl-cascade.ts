import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite, createOctahedronVertices } from "../metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "../types.js";

const DEFAULT_PARAMS = {
  bowlCurvature: 0.06,
  objectCount: 10,
} as const;

export const heightfieldBowlCascadeScenario: ScenarioDefinition = {
  id: "heightfield-bowl-cascade",
  revision: 1,
  title: "Heightfield Bowl Cascade",
  summary:
    "Mixed spheres, boxes, capsules, and convex hulls cascading into a curved Heightfield terrain basin without tunneling or seam snagging.",
  category: "terrain",
  tags: ["heightfield", "terrain", "convex-hull", "cascade", "narrowphase"],
  learningObjective:
    "Verify smooth multi-shape contact resolution across curved Heightfield cell boundaries without tunneling beneath terrain elevation.",
  failureSignature:
    "Missing heightfield cell lookup or inverted triangle normals let dynamic bodies tunnel below the bowl floor (y < -0.5 m).",
  requiredCapabilities: ["rigid-body-3d", "shape-heightfield", "shape-convex-hull"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "bowlCurvature",
      label: "Bowl curvature",
      type: "number",
      unit: "1/m",
      default: DEFAULT_PARAMS.bowlCurvature,
      min: 0.01,
      max: 0.14,
      step: 0.01,
    },
    {
      key: "objectCount",
      label: "Cascading objects",
      type: "number",
      unit: "count",
      default: DEFAULT_PARAMS.objectCount,
      min: 4,
      max: 24,
      step: 2,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (10 Mixed Shapes)",
      description: "10 mixed primitives and hulls settling in a parabolic basin.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 180,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "crowded-bowl",
      label: "Crowded Cascade (20 Shapes)",
      description: "Higher density cascade into a steeper bowl.",
      seed: 7,
      dt: 1 / 60,
      targetSteps: 200,
      params: { bowlCurvature: 0.09, objectCount: 20 },
      isReference: false,
    },
  ],

  camera: {
    id: "overview",
    label: "Basin 3/4",
    projection: "perspective",
    position: [9.5, 9.0, 11.5],
    target: [0, 1.5, 0],
    fov: 45,
  },
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: false,
    jointAnchors: false,
    sleepingState: true,
    waterPlane: false,
  },
  sourceFiles: ["site/src/scenarios/catalogue/heightfield-bowl-cascade.ts"],
  docLinks: [{ label: "Heightfield & Terrain Shapes", href: "docs/?doc=shapes" }],
  relatedTests: [
    "cpp/tests/phase_a_narrowphase_tests.cpp::SmoothSlidingAcrossMultiTriangleFlatFloorAndHeightfield",
  ],

  setup(ctx: ScenarioContext): void {
    const { world, params, rng } = ctx;
    const curvature = Number(params.bowlCurvature ?? 0.06);
    const count = Math.max(4, Math.round(Number(params.objectCount ?? 10)));

    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    const rows = 15;
    const cols = 15;
    const cell = 1.0;
    const heights = new Float32Array(rows * cols);
    const halfR = (rows - 1) * 0.5;
    const halfC = (cols - 1) * 0.5;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const dx = (c - halfC) * cell;
        const dz = (r - halfR) * cell;
        heights[r * cols + c] = curvature * (dx * dx + dz * dz);
      }
    }
    const hfHandle = world.createHeightfieldShape(rows, cols, cell, cell, heights);
    world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 0,
      y: 0,
      z: 0,
      shape: SHAPES.HEIGHTFIELD,
      shapeHandle: hfHandle,
      sFriction: 0.5,
      kFriction: 0.4,
      restitution: 0.15,
    });
    ctx.registerVisual({ bodyId: 1, shape: "heightfield", colorHex: 0x64748b });

    const hullHandle = world.createConvexHullShape(createOctahedronVertices(0.55));
    const dynamicIds: number[] = [];

    for (let i = 0; i < count; i++) {
      const id = 10 + i;
      const angle = (i / count) * Math.PI * 2;
      const rad = 2.0 + rng.range(0, 1.8);
      const x = Math.cos(angle) * rad;
      const z = Math.sin(angle) * rad;
      const y = 3.2 + (i % 4) * 1.1;
      dynamicIds.push(id);

      const kind = i % 4;
      if (kind === 0) {
        world.createBody({
          id,
          type: BODY_TYPES.DYNAMIC_OBJECT,
          x,
          y,
          z,
          shape: SHAPES.SPHERE,
          radius: 0.48,
          density: 1.0,
          restitution: 0.2,
        });
        ctx.registerVisual({ bodyId: id, shape: "sphere", radius: 0.48, colorIndex: i % 3 });
      } else if (kind === 1) {
        world.createBody({
          id,
          type: BODY_TYPES.DYNAMIC_OBJECT,
          x,
          y,
          z,
          shape: SHAPES.BOX,
          width: 0.85,
          height: 0.85,
          depth: 0.85,
          density: 1.0,
          restitution: 0.1,
        });
        ctx.registerVisual({ bodyId: id, shape: "box", size: [0.85, 0.85, 0.85], colorIndex: i % 3 });
      } else if (kind === 2) {
        world.createBody({
          id,
          type: BODY_TYPES.DYNAMIC_OBJECT,
          x,
          y,
          z,
          shape: SHAPES.CAPSULE,
          radius: 0.34,
          halfHeight: 0.42,
          density: 1.0,
          restitution: 0.1,
        });
        ctx.registerVisual({ bodyId: id, shape: "capsule", radius: 0.34, halfHeight: 0.42, colorIndex: i % 3 });
      } else {
        world.createBody({
          id,
          type: BODY_TYPES.DYNAMIC_OBJECT,
          x,
          y,
          z,
          shape: SHAPES.CONVEX_HULL,
          shapeHandle: hullHandle,
          density: 1.0,
          restitution: 0.15,
        });
        ctx.registerVisual({ bodyId: id, shape: "hull", colorIndex: i % 3 });
      }
    }

    ctx.setMeta("dynamicIds", dynamicIds);
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const ids = ctx.getMeta<number[]>("dynamicIds") ?? [];
    let minY = Infinity;
    let avgDist = 0;
    let count = 0;
    for (const id of ids) {
      const b = ctx.world.getBodyById(id);
      if (!b) continue;
      if (b.y < minY) minY = b.y;
      avgDist += Math.hypot(b.x, b.z);
      count++;
    }
    return {
      minBodyY: Number.isFinite(minY) ? minY : 0,
      avgRadialDistM: count > 0 ? avgDist / count : 0,
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
  ): InvariantResult[] {
    const results: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];
    if (step === 180) {
      results.push({
        id: "heightfield-no-tunnel",
        label: "All shapes stay above heightfield bowl floor",
        passed: (measurements.minBodyY ?? -9) > -0.25,
        step,
        observed: measurements.minBodyY ?? -9,
        expected: "> -0.25 m",
        unit: "m",
      });
    }
    return results;
  },
};
