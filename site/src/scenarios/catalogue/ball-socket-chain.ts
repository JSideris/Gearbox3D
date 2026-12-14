import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import type { BallSocketJoint } from "../../../../typescript/src/joints.js";
import { checkAllBodiesFinite } from "../metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "../types.js";

const DEFAULT_PARAMS = {
  linkCount: 5,
  positionIterations: 6,
} as const;

export const ballSocketChainScenario: ScenarioDefinition = {
  id: "ball-socket-chain",
  revision: 1,
  title: "5-Link Ball-Socket Chain",
  summary:
    "Five-link 3D BallSocketJoint pendulum chain swinging under gravity, verifying tight bilateral anchor constraint satisfaction (< 0.05 m gap).",
  category: "machinery",
  tags: ["ball-socket", "chain", "pendulum", "bilateral", "joints"],
  learningObjective:
    "Verify multi-link bilateral BallSocketJoint chain stability and position-correction convergence under gravitational tension.",
  failureSignature:
    "Weak bilateral solver convergence or missing joint position correction stretches link anchors past 0.05 m under swing tension.",
  requiredCapabilities: ["rigid-body-3d", "joints-ball-socket"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "linkCount",
      label: "Chain links",
      type: "number",
      unit: "count",
      default: DEFAULT_PARAMS.linkCount,
      min: 2,
      max: 8,
      step: 1,
    },
    {
      key: "positionIterations",
      label: "Position iterations",
      type: "number",
      default: DEFAULT_PARAMS.positionIterations,
      min: 1,
      max: 12,
      step: 1,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (5-Link Chain)",
      description: "5 rigid links swinging from horizontal release under gravity.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 180,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "long-chain",
      label: "Long Chain (8 Links)",
      description: "8-link stress chain.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 180,
      params: { linkCount: 8, positionIterations: 8 },
      isReference: false,
    },
  ],

  camera: {
    id: "front",
    label: "Chain Overview",
    projection: "perspective",
    position: [1.5, 4.5, 11.5],
    target: [1.5, 3.0, 0],
    fov: 45,
  },
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: false,
    jointAnchors: true,
    sleepingState: false,
    waterPlane: false,
  },
  sourceFiles: ["site/src/scenarios/catalogue/ball-socket-chain.ts"],
  docLinks: [{ label: "Ball-Socket & Bilateral Joints", href: "docs/?doc=joints" }],
  relatedTests: [
    "cpp/tests/phase3_shapes_joints_queries_tests.cpp::BallSocketDistanceAndSpringJoints",
  ],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const linkCount = Math.max(2, Math.round(Number(params.linkCount ?? 5)));
    const posIters = Math.max(1, Math.round(Number(params.positionIterations ?? 6)));

    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setVelocityIterations(14);
    world.setPositionIterations(posIters);

    const anchor = world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 0,
      y: 7.0,
      z: 0,
      shape: SHAPES.SPHERE,
      radius: 0.25,
      categoryBits: 0x1,
      maskBits: 0x0,
    });
    ctx.registerVisual({ bodyId: 1, shape: "sphere", radius: 0.25, colorIndex: 1 });

    const joints: BallSocketJoint[] = [];
    let prev = anchor;
    const linkLen = 1.0;

    for (let i = 0; i < linkCount; i++) {
      const id = 10 + i;
      const body = world.createBody({
        id,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        x: (i + 0.5) * linkLen,
        y: 7.0,
        z: 0,
        shape: SHAPES.BOX,
        width: linkLen * 0.9,
        height: 0.22,
        depth: 0.22,
        density: 1.0,
        linearDamping: 0.05,
        angularDamping: 0.05,
        canSleep: false,
        categoryBits: 0x2,
        maskBits: 0x0,
      });
      ctx.registerVisual({
        bodyId: id,
        shape: "box",
        size: [linkLen * 0.9, 0.22, 0.22],
        colorIndex: i % 3,
      });

      const j = world.createBallSocketJoint(prev, body, {
        id: 100 + i,
        anchorA: i === 0 ? { x: 0, y: 0, z: 0 } : { x: linkLen * 0.5, y: 0, z: 0 },
        anchorB: { x: -linkLen * 0.5, y: 0, z: 0 },
      });
      joints.push(j);
      prev = body;
    }

    ctx.setMeta("joints", joints);
    ctx.setMeta("maxAnchorGapM", 0);
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const joints = ctx.getMeta<BallSocketJoint[]>("joints") ?? [];
    let curMaxGap = 0;
    for (const j of joints) {
      const wa = j.bodyA.localToWorld(j.anchorA);
      const wb = j.bodyB.localToWorld(j.anchorB);
      const gap = Math.hypot(wb.x - wa.x, wb.y - wa.y, wb.z - wa.z);
      if (gap > curMaxGap) curMaxGap = gap;
    }
    const maxGap = Math.max(ctx.getMeta<number>("maxAnchorGapM") ?? 0, curMaxGap);
    ctx.setMeta("maxAnchorGapM", maxGap);
    const tip = joints.length > 0 ? joints[joints.length - 1].bodyB : null;
    return {
      currentAnchorGapM: curMaxGap,
      maxAnchorGapM: maxGap,
      tipY: tip ? tip.y : 0,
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
        id: "chain-anchor-gap",
        label: "Max BallSocket anchor separation error",
        passed: (measurements.maxAnchorGapM ?? 9) < 0.05,
        step,
        observed: measurements.maxAnchorGapM ?? 9,
        expected: "< 0.05 m",
        unit: "m",
      });
    }
    return results;
  },
};
