import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite, computeMechanicalEnergy } from "../metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "../types.js";

const DEFAULT_PARAMS = {
  approachSpeed: 5.0,
  restitution: 1.0,
  hasKrb: true,
} as const;

export const elasticHeadOnSpheresScenario: ScenarioDefinition = {
  id: "elastic-head-on-spheres",
  revision: 1,
  title: "Elastic Head-On Spheres & KRB",
  summary:
    "Newton's-cradle elastic momentum exchange between equal-mass zero-G spheres alongside a vertical KRB-bouncing sphere conserving mechanical energy.",
  category: "energy",
  tags: ["elastic", "momentum", "krb", "energy", "restitution"],
  learningObjective:
    "Verify exact equal-mass elastic velocity swap (v1 <-> v2) and zero fake energy gain under KRB.",
  failureSignature:
    "Incorrect restitution bias or missing KRB causes kinetic energy to grow above E_0 or fails to transfer momentum cleanly.",
  requiredCapabilities: ["rigid-body-3d", "krb"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "approachSpeed",
      label: "Approach speed",
      type: "number",
      unit: "m/s",
      default: DEFAULT_PARAMS.approachSpeed,
      min: 1.0,
      max: 12.0,
      step: 0.5,
    },
    {
      key: "restitution",
      label: "Restitution",
      type: "number",
      default: DEFAULT_PARAMS.restitution,
      min: 0,
      max: 1,
      step: 0.05,
    },
    {
      key: "hasKrb",
      label: "Enable KRB",
      type: "boolean",
      default: DEFAULT_PARAMS.hasKrb,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (Elastic e = 1.0)",
      description:
        "Matches SphereSphereHeadOnElasticCollision with conservative energy monitor enabled.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 120,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "inelastic",
      label: "Inelastic (e = 0.5)",
      description: "Demonstrates physical energy dissipation with e < 1.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 120,
      params: { approachSpeed: 5.0, restitution: 0.5, hasKrb: true },
      isReference: false,
    },
  ],

  camera: {
    id: "front",
    label: "Front View",
    projection: "perspective",
    position: [0, 3.2, 10.5],
    target: [0, 2.0, 0],
    fov: 44,
  },
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: false,
    jointAnchors: false,
    sleepingState: false,
    waterPlane: false,
  },
  monitors: {
    energy: {
      enabled: true,
      maxGainRatio: 1.04,
      maxGainAbsJ: 0.25,
      baselineStep: 0,
      disableOnUserMutation: true,
    },
  },
  sourceFiles: ["site/src/scenarios/catalogue/elastic-head-on-spheres.ts"],
  docLinks: [{ label: "KRB & Energy Conservation", href: "docs/?doc=collisions" }],
  relatedTests: [
    "cpp/tests/collision_and_energy_tests.cpp::SphereSphereHeadOnElasticCollision",
    "cpp/tests/collision_and_energy_tests.cpp::BouncingSphereConservesEnergyUnderKrb",
  ],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const speed = Number(params.approachSpeed ?? 5.0);
    const e = Number(params.restitution ?? 1.0);
    const hasKrb = Boolean(params.hasKrb ?? true);

    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setHasKrb(hasKrb);

    world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      y: 0,
      shape: SHAPES.PLANE,
      nx: 0,
      ny: 1,
      nz: 0,
      restitution: e,
      sFriction: 0,
      kFriction: 0,
    });
    ctx.registerVisual({ bodyId: 1, shape: "plane", hiddenInShowcase: true });

    // Pair of zero-G spheres colliding head-on (gscale = 0)
    world.createBody({
      id: 10,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: -2.2,
      y: 2.5,
      z: 0,
      vx: speed,
      gscale: 0,
      shape: SHAPES.SPHERE,
      radius: 0.6,
      mass: 2.0,
      restitution: e,
      sFriction: 0,
      kFriction: 0,
      canSleep: false,
    });
    world.createBody({
      id: 11,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: 0.2,
      y: 2.5,
      z: 0,
      vx: 0,
      gscale: 0,
      shape: SHAPES.SPHERE,
      radius: 0.6,
      mass: 2.0,
      restitution: e,
      sFriction: 0,
      kFriction: 0,
      canSleep: false,
    });
    ctx.registerVisual({ bodyId: 10, shape: "sphere", radius: 0.6, colorIndex: 0 });
    ctx.registerVisual({ bodyId: 11, shape: "sphere", radius: 0.6, colorIndex: 2 });

    // Vertical bouncing sphere under gravity with KRB (offset in Z so sphere #11 never hits it)
    world.createBody({
      id: 12,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: 3.5,
      y: 3.5,
      z: -2.8,
      shape: SHAPES.SPHERE,
      radius: 0.5,
      mass: 1.0,
      restitution: e,
      sFriction: 0,
      kFriction: 0,
      canSleep: false,
    });
    ctx.registerVisual({ bodyId: 12, shape: "sphere", radius: 0.5, colorIndex: 1 });

    // Track exact initial energy (gscale=0 spheres have 0 PE, bouncer has m*g*y)
    const e0 =
      0.5 * 2.0 * speed * speed + 1.0 * 9.81 * 3.5;
    ctx.setMeta("initialEnergyJ", e0);
    ctx.setMeta("approachSpeed", speed);
    ctx.setMeta("peakRatio", 1.0);
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const s1 = ctx.world.getBodyById(10);
    const s2 = ctx.world.getBodyById(11);
    const bouncer = ctx.world.getBodyById(12);
    const e0 = ctx.getMeta<number>("initialEnergyJ") ?? 1;

    // Zero-G spheres contribute KE only; bouncer contributes KE + PE
    const ke1 = s1 ? 0.5 * s1.mass * (s1.vx * s1.vx + s1.vy * s1.vy + s1.vz * s1.vz) : 0;
    const ke2 = s2 ? 0.5 * s2.mass * (s2.vx * s2.vx + s2.vy * s2.vy + s2.vz * s2.vz) : 0;
    const eBouncer = bouncer
      ? 0.5 * bouncer.mass * (bouncer.vx * bouncer.vx + bouncer.vy * bouncer.vy + bouncer.vz * bouncer.vz) +
        bouncer.mass * 9.81 * bouncer.y
      : 0;
    const totalEnergyJ = ke1 + ke2 + eBouncer;
    const energyRatio = totalEnergyJ / Math.max(1e-6, e0);
    const peakRatio = Math.max(ctx.getMeta<number>("peakRatio") ?? 1.0, energyRatio);
    ctx.setMeta("peakRatio", peakRatio);

    return {
      sphere1Vx: s1 ? s1.vx : 0,
      sphere2Vx: s2 ? s2.vx : 0,
      bouncerY: bouncer ? bouncer.y : 0,
      totalEnergyJ,
      energyRatio,
      peakEnergyRatio: peakRatio,
      worldEnergyCheckJ: computeMechanicalEnergy(ctx.world, 9.81),
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
  ): InvariantResult[] {
    const results: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];
    if (step === 120) {
      const speed = ctx.getMeta<number>("approachSpeed") ?? 5.0;
      const e = Number(ctx.params.restitution ?? 1.0);
      const expectedV2 = 0.5 * (1 + e) * speed;
      results.push({
        id: "elastic-momentum-swap",
        label: "Head-on sphere velocity transfer",
        passed: Math.abs((measurements.sphere2Vx ?? 0) - expectedV2) < 0.25,
        step,
        observed: measurements.sphere2Vx ?? 0,
        expected: `~ ${expectedV2.toFixed(2)} m/s`,
        unit: "m/s",
        bodyId: 11,
      });
      results.push({
        id: "krb-energy-ceiling",
        label: "Peak mechanical energy ratio",
        passed: (measurements.peakEnergyRatio ?? 2) <= 1.03,
        step,
        observed: measurements.peakEnergyRatio ?? 2,
        expected: "<= 1.03",
        bodyId: 12,
      });
    }
    return results;
  },
};
