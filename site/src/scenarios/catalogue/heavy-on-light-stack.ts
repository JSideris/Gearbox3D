import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite } from "../metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "../types.js";

const DEFAULT_PARAMS = {
  massRatio: 5.0,
  velocityIterations: 12,
  positionIterations: 4,
} as const;

export const heavyOnLightStackScenario: ScenarioDefinition = {
  id: "heavy-on-light-stack",
  revision: 1,
  title: "Heavy-on-Light Stack",
  summary:
    "Mass-ratio stability stress test: a 5× (or 10×) heavy top block supported by light base blocks under KRB contact resolution.",
  category: "contact",
  tags: ["stack", "mass-ratio", "krb", "contact", "stability"],
  learningObjective:
    "Inspect how sequential impulse iteration count and KRB handle large mass ratios without sinking or lateral collapse.",
  failureSignature:
    "Insufficient solver stiffness or position correction causes the heavy top block to crush through the light lower blocks.",
  requiredCapabilities: ["rigid-body-3d", "krb"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "massRatio",
      label: "Top/base mass ratio",
      type: "number",
      unit: "ratio",
      default: DEFAULT_PARAMS.massRatio,
      min: 1,
      max: 15,
      step: 1,
    },
    {
      key: "velocityIterations",
      label: "Velocity iterations",
      type: "number",
      default: DEFAULT_PARAMS.velocityIterations,
      min: 4,
      max: 24,
      step: 1,
    },
    {
      key: "positionIterations",
      label: "Position iterations",
      type: "number",
      default: DEFAULT_PARAMS.positionIterations,
      min: 1,
      max: 10,
      step: 1,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (5× Mass Ratio)",
      description: "5 kg top box resting on three 1 kg base boxes.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 180,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "ten-x-ratio",
      label: "Stress (10× Mass Ratio)",
      description: "10 kg top block over 1 kg base blocks.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 180,
      params: { massRatio: 10.0, velocityIterations: 14, positionIterations: 5 },
      isReference: false,
    },
  ],

  camera: {
    id: "front",
    label: "Front 3/4",
    projection: "perspective",
    position: [3.2, 4.2, 8.2],
    target: [0, 2.0, 0],
    fov: 44,
  },
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: false,
    jointAnchors: false,
    sleepingState: true,
    waterPlane: false,
  },
  sourceFiles: ["site/src/scenarios/catalogue/heavy-on-light-stack.ts"],
  docLinks: [{ label: "Contact Solver & KRB", href: "docs/?doc=collisions" }],
  relatedTests: [
    "cpp/tests/phase2_krb_islands_simd_tests.cpp::KrbBounceEnergyConservationAndLoadedStack",
  ],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const ratio = Number(params.massRatio ?? 5.0);
    const velIters = Math.round(Number(params.velocityIterations ?? 12));
    const posIters = Math.round(Number(params.positionIterations ?? 4));

    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setVelocityIterations(velIters);
    world.setPositionIterations(posIters);
    world.setHasKrb(true);

    world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      y: 0,
      shape: SHAPES.PLANE,
      nx: 0,
      ny: 1,
      nz: 0,
      sFriction: 0.75,
      kFriction: 0.65,
      restitution: 0.0,
    });
    ctx.registerVisual({ bodyId: 1, shape: "plane", hiddenInShowcase: true });

    for (let i = 0; i < 3; i++) {
      world.createBody({
        id: 10 + i,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        x: 0,
        y: 0.5 + i * 1.0,
        z: 0,
        shape: SHAPES.BOX,
        width: 1.0,
        height: 1.0,
        depth: 1.0,
        mass: 1.0,
        sFriction: 0.75,
        kFriction: 0.65,
        restitution: 0.0,
      });
      ctx.registerVisual({
        bodyId: 10 + i,
        shape: "box",
        size: [1, 1, 1],
        colorIndex: 2,
      });
    }

    world.createBody({
      id: 13,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: 0,
      y: 3.6,
      z: 0,
      shape: SHAPES.BOX,
      width: 1.2,
      height: 1.2,
      depth: 1.2,
      mass: ratio,
      sFriction: 0.75,
      kFriction: 0.65,
      restitution: 0.0,
    });
    ctx.registerVisual({
      bodyId: 13,
      shape: "box",
      size: [1.2, 1.2, 1.2],
      colorIndex: 0,
    });
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const top = ctx.world.getBodyById(13);
    let maxDrift = 0;
    for (let id = 10; id <= 13; id++) {
      const b = ctx.world.getBodyById(id);
      if (b) {
        const d = Math.hypot(b.x, b.z);
        if (d > maxDrift) maxDrift = d;
      }
    }
    const topY = top ? top.y : 0;
    const compressionM = Math.max(0, 3.6 - topY);
    return {
      topY,
      compressionM,
      maxLateralDriftM: maxDrift,
      topSpeedMps: top ? Math.hypot(top.vx, top.vy, top.vz) : 0,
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
        id: "heavy-top-height",
        label: "Heavy top box remains supported",
        passed: (measurements.topY ?? 0) > 3.25,
        step,
        observed: measurements.topY ?? 0,
        expected: "> 3.25 m",
        unit: "m",
        bodyId: 13,
      });
      results.push({
        id: "heavy-stack-drift",
        label: "Stack lateral drift bounded",
        passed: (measurements.maxLateralDriftM ?? 9) < 0.25,
        step,
        observed: measurements.maxLateralDriftM ?? 9,
        expected: "< 0.25 m",
        unit: "m",
        bodyId: 13,
      });
    }
    return results;
  },
};
