import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite } from "../metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "../types.js";

const DEFAULT_PARAMS = {
  islandCols: 4,
  islandRows: 3,
} as const;

export const multiIslandSleepStressScenario: ScenarioDefinition = {
  id: "multi-island-sleep-stress",
  revision: 1,
  title: "Multi-Island Sleep & Stress Grid",
  summary:
    "12+ independent dynamic islands (stacks, springs, hinges, and a spherical ForceField) exercising parallel island solving, AVL-balanced BVH depth (<= 12), and independent sleeping.",
  category: "stress",
  tags: ["stress", "islands", "sleeping", "bvh", "force-field", "parallel"],
  learningObjective:
    "Verify multi-island DFS partitioning, independent island sleep convergence, and bounded BVH tree height under mixed constraints.",
  failureSignature:
    "Broken island partitioning or unbalanced BVH rotations cause excessive tree depth (> 12) or prevent quiet islands from sleeping independently of active ones.",
  requiredCapabilities: ["rigid-body-3d", "joints-spring", "joints-hinge"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "islandCols",
      label: "Island grid columns",
      type: "number",
      unit: "count",
      default: DEFAULT_PARAMS.islandCols,
      min: 2,
      max: 5,
      step: 1,
    },
    {
      key: "islandRows",
      label: "Island grid rows",
      type: "number",
      unit: "count",
      default: DEFAULT_PARAMS.islandRows,
      min: 2,
      max: 4,
      step: 1,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (12 Independent Islands)",
      description:
        "Matches MultiIslandMtStressAndStability: 4×3 grid of stacks, springs, hinges, and a spherical updraft ForceField.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 180,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "twenty-islands",
      label: "Dense Grid (20 Islands)",
      description: "5×4 island stress grid.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 180,
      params: { islandCols: 5, islandRows: 4 },
      isReference: false,
    },
  ],

  camera: {
    id: "aerial",
    label: "Aerial Grid",
    projection: "perspective",
    position: [13, 12.5, 16],
    target: [0, 1.5, 0],
    fov: 46,
  },
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: false,
    jointAnchors: true,
    sleepingState: true,
    waterPlane: false,
  },
  sourceFiles: ["site/src/scenarios/catalogue/multi-island-sleep-stress.ts"],
  docLinks: [{ label: "DFS Islands & Parallel PGS", href: "docs/?doc=performance" }],
  relatedTests: [
    "cpp/tests/phase_c_joints_and_simd_perf_tests.cpp::MultiIslandMtStressAndStability",
  ],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const cols = Math.max(2, Math.round(Number(params.islandCols ?? 4)));
    const rows = Math.max(2, Math.round(Number(params.islandRows ?? 3)));

    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    // Ground plane
    world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      y: 0,
      shape: SHAPES.PLANE,
      nx: 0,
      ny: 1,
      nz: 0,
      sFriction: 0.7,
      kFriction: 0.6,
      restitution: 0.0,
    });
    ctx.registerVisual({ bodyId: 1, shape: "plane", hiddenInShowcase: true });

    let nextId = 10;
    const spacing = 4.2;
    const xOff = ((cols - 1) * spacing) * 0.5;
    const zOff = ((rows - 1) * spacing) * 0.5;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cx = c * spacing - xOff;
        const cz = r * spacing - zOff;
        const idx = r * cols + c;

        if (idx === 0) {
          // Island 0: Active spherical ForceField lifting a bouncing sphere so it never sleeps
          world.createForceField({
            shape: "sphere",
            center: { x: cx, y: 1.5, z: cz },
            radius: 2.0,
            force: { x: 0, y: 16.0, z: 0 },
          });
          const id = nextId++;
          world.createBody({
            id,
            type: BODY_TYPES.DYNAMIC_OBJECT,
            x: cx,
            y: 1.2,
            z: cz,
            shape: SHAPES.SPHERE,
            radius: 0.45,
            density: 1.0,
            canSleep: false,
          });
          ctx.registerVisual({ bodyId: id, shape: "sphere", radius: 0.45, colorHex: 0x0ea5e9 });
        } else if (idx % 3 === 1) {
          // Quiet 2-box stack that settles and sleeps independently
          for (let k = 0; k < 2; k++) {
            const id = nextId++;
            world.createBody({
              id,
              type: BODY_TYPES.DYNAMIC_OBJECT,
              x: cx,
              y: 0.45 + k * 0.9,
              z: cz,
              shape: SHAPES.BOX,
              width: 0.9,
              height: 0.9,
              depth: 0.9,
              density: 1.0,
              sFriction: 0.7,
              kFriction: 0.6,
              restitution: 0.0,
              canSleep: true,
              sleepTimeRequired: 0.35,
            });
            ctx.registerVisual({
              bodyId: id,
              shape: "box",
              size: [0.9, 0.9, 0.9],
              colorIndex: k % 3,
              instanceGroup: `stack-${k % 2}`,
            });
          }
        } else if (idx % 3 === 2) {
          // Damped spring oscillator
          const anchorId = nextId++;
          const bobId = nextId++;
          const anchor = world.createBody({
            id: anchorId,
            type: BODY_TYPES.FIXED_OBJECT,
            x: cx,
            y: 3.2,
            z: cz,
            shape: SHAPES.BOX,
            width: 0.4,
            height: 0.4,
            depth: 0.4,
          });
          const bob = world.createBody({
            id: bobId,
            type: BODY_TYPES.DYNAMIC_OBJECT,
            x: cx,
            y: 1.6,
            z: cz,
            shape: SHAPES.SPHERE,
            radius: 0.4,
            density: 1.0,
            canSleep: true,
            sleepTimeRequired: 0.4,
          });
          ctx.registerVisual({ bodyId: anchorId, shape: "box", size: [0.4, 0.4, 0.4], colorIndex: 1 });
          ctx.registerVisual({ bodyId: bobId, shape: "sphere", radius: 0.4, colorIndex: 0 });
          world.createSpringJoint(anchor, bob, {
            id: 500 + idx,
            anchorA: { x: 0, y: 0, z: 0 },
            anchorB: { x: 0, y: 0, z: 0 },
            length: 1.5,
            frequencyHz: 3.5,
            dampingRatio: 0.75,
          });
        } else {
          // Motorized hinge spinner (stays awake in its own island)
          const postId = nextId++;
          const armId = nextId++;
          const post = world.createBody({
            id: postId,
            type: BODY_TYPES.FIXED_OBJECT,
            x: cx,
            y: 1.5,
            z: cz,
            shape: SHAPES.BOX,
            width: 0.35,
            height: 0.35,
            depth: 0.35,
            categoryBits: 0x1,
            maskBits: 0x0,
          });
          const arm = world.createBody({
            id: armId,
            type: BODY_TYPES.DYNAMIC_OBJECT,
            x: cx,
            y: 1.5,
            z: cz,
            shape: SHAPES.BOX,
            width: 1.6,
            height: 0.2,
            depth: 0.2,
            density: 1.0,
            canSleep: false,
            categoryBits: 0x2,
            maskBits: 0x0,
          });
          ctx.registerVisual({ bodyId: postId, shape: "box", size: [0.35, 0.35, 0.35], colorIndex: 1 });
          ctx.registerVisual({ bodyId: armId, shape: "box", size: [1.6, 0.2, 0.2], colorIndex: 2 });
          world.createHingeJoint(post, arm, {
            id: 600 + idx,
            anchorA: { x: 0, y: 0, z: 0 },
            anchorB: { x: 0, y: 0, z: 0 },
            axisA: { x: 0, y: 1, z: 0 },
            axisB: { x: 0, y: 1, z: 0 },
            enableMotor: true,
            motorSpeed: 3.0,
            maxMotorTorque: 20.0,
          });
        }
      }
    }
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const { world } = ctx;
    let sleepingDynamic = 0;
    let awakeDynamic = 0;
    world.iterateBodies((b) => {
      if (b.type !== BODY_TYPES.DYNAMIC_OBJECT) return;
      if (b.isSleeping) sleepingDynamic++;
      else awakeDynamic++;
    });

    let bvhMaxDepth = 0;
    if (world.getDiagnosticsEnabled()) {
      const nodes = world.getDiagnosticBvhNodes();
      for (let i = 0; i < nodes.length; i++) {
        if (nodes[i].depth > bvhMaxDepth) bvhMaxDepth = nodes[i].depth;
      }
    }

    return {
      totalBodies: world.getBodyCount(),
      sleepingDynamic,
      awakeDynamic,
      bvhMaxDepth,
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
        id: "independent-island-sleep",
        label: "Quiet islands sleep while active islands remain awake",
        passed:
          (measurements.sleepingDynamic ?? 0) >= 4 &&
          (measurements.awakeDynamic ?? 0) >= 2,
        step,
        observed: measurements.sleepingDynamic ?? 0,
        expected: ">= 4 sleeping & >= 2 awake dynamic bodies",
      });
      if (ctx.world.getDiagnosticsEnabled()) {
        results.push({
          id: "bvh-depth-bounded",
          label: "AVL-balanced BVH depth <= 12",
          passed: (measurements.bvhMaxDepth ?? 99) <= 12,
          step,
          observed: measurements.bvhMaxDepth ?? 99,
          expected: "<= 12",
        });
      }
    }
    return results;
  },
};
