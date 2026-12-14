import { BODY_TYPES, SHAPES } from "../../../typescript/src/constants.js";
import {
  checkAllBodiesFinite,
  computeEnergyBreakdown,
  cppEulerXYZToQuat,
  quatFromAxisAngle,
} from "./metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "./types.js";

const DEFAULT_PARAMS = {
  hasKrb: true,
  restitution: 1.0,
  dropHeight: 3.5,
  initialSpinScale: 1.0,
  gravity: -9.81,
  layout: "single",
} as const;

export const spinningObliqueBounceScenario: ScenarioDefinition = {
  id: "spinning-oblique-bounce",
  revision: 1,
  title: "Spinning Oblique Bounce",
  summary:
    "3D Kinematic Restitution Balancing (KRB) conservation test: a spinning tilted box bouncing elastically on a plane without gaining fake energy.",
  category: "energy",
  tags: ["krb", "energy", "restitution", "inertia", "canonical"],
  learningObjective:
    "Verify 3D KRB energy conservation under oblique spinning impacts and compare against the KRB-off ablation.",
  requiredCapabilities: ["rigid-body-3d", "krb"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "hasKrb",
      label: "Enable KRB",
      type: "boolean",
      default: DEFAULT_PARAMS.hasKrb,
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
      key: "dropHeight",
      label: "Drop height",
      type: "number",
      unit: "m",
      default: DEFAULT_PARAMS.dropHeight,
      min: 1.0,
      max: 8.0,
      step: 0.25,
    },
    {
      key: "initialSpinScale",
      label: "Initial spin scale",
      type: "number",
      default: DEFAULT_PARAMS.initialSpinScale,
      min: 0,
      max: 3,
      step: 0.25,
    },
    {
      key: "gravity",
      label: "Gravity Y",
      type: "number",
      unit: "m/s^2",
      default: DEFAULT_PARAMS.gravity,
      min: -20,
      max: -1,
      step: 0.1,
    },
    {
      key: "layout",
      label: "Scene layout",
      type: "enum",
      default: DEFAULT_PARAMS.layout,
      options: [
        { value: "single", label: "Single Spinning Box (C++ Match)" },
        { value: "quad", label: "Showcase Quad (2 Spheres + 2 Boxes)" },
      ],
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (KRB ON · C++ Match)",
      description:
        "Exact match for cpp/tests/phase_b_solver_krb_inertia_tests.cpp::SpinningObliqueBoxElasticBounceConservesEnergyUnderKrb.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 450,
      params: { ...DEFAULT_PARAMS, hasKrb: true, layout: "single" },
      isReference: true,
    },
    {
      id: "krb-off",
      label: "KRB OFF (Ablation)",
      description:
        "Disables KRB to expose artificial position-correction energy gain during elastic oblique bounces.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 450,
      params: { ...DEFAULT_PARAMS, hasKrb: false, layout: "single" },
      isReference: false,
    },
    {
      id: "showcase-quad",
      label: "Showcase Quad (2 Spheres + 2 Boxes)",
      description:
        "Migrated KRB bounce quartet from examples/showcase.html.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 360,
      params: { ...DEFAULT_PARAMS, hasKrb: true, layout: "quad" },
      isReference: false,
    },
  ],

  camera: {
    id: "front-angle",
    label: "Front 3/4",
    projection: "perspective",
    position: [0, 5.2, 11.5],
    target: [0, 2.2, 0],
    fov: 45,
  },
  cameraPresets: [
    {
      id: "front-angle",
      label: "Front 3/4",
      projection: "perspective",
      position: [0, 5.2, 11.5],
      target: [0, 2.2, 0],
      fov: 45,
    },
    {
      id: "side-close",
      label: "Close Side",
      projection: "perspective",
      position: [7.5, 3.2, 5.5],
      target: [0, 1.8, 0],
      fov: 42,
    },
  ],
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: true,
    jointAnchors: false,
    sleepingState: false,
    waterPlane: false,
  },
  sourceFiles: ["site/src/scenarios/spinning-oblique-bounce.ts"],
  failureSignature:
    "Without KRB, position-correction displacement injects artificial rebound energy on oblique corner impacts, pushing E_peak / E_0 above 1.03.",
  monitors: {
    energy: {
      enabled: true,
      maxGainRatio: 1.035,
      maxGainAbsJ: 0.25,
      baselineStep: 0,
      disableOnUserMutation: true,
    },
  },
  docLinks: [
    { label: "KRB & Solver Architecture", href: "docs/?doc=architecture-pipeline" },
    {
      label: "C++ KRB Inertia Tests",
      href: "https://github.com/JSideris/Gearbox3D/blob/master/cpp/tests/phase_b_solver_krb_inertia_tests.cpp",
    },
  ],
  relatedTests: [
    "cpp/tests/phase_b_solver_krb_inertia_tests.cpp::SpinningObliqueBoxElasticBounceConservesEnergyUnderKrb",
  ],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const hasKrb = Boolean(params.hasKrb ?? true);
    const restitution = Number(params.restitution ?? 1.0);
    const dropHeight = Number(params.dropHeight ?? 3.5);
    const spinScale = Number(params.initialSpinScale ?? 1.0);
    const gravity = Number(params.gravity ?? -9.81);
    const layout = String(params.layout ?? "single");

    world.setTimeStep(ctx.dt);
    world.setGravity(0, gravity, 0);
    world.setHasKrb(hasKrb);

    world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 0,
      y: 0,
      z: 0,
      shape: SHAPES.PLANE,
      nx: 0,
      ny: 1,
      nz: 0,
      restitution,
      sFriction: 0.0,
      kFriction: 0.0,
    });
    ctx.registerVisual({
      bodyId: 1,
      shape: "plane",
      hiddenInShowcase: true,
    });

    if (layout === "quad") {
      for (let i = 0; i < 2; i++) {
        const id = 10 + i;
        world.createBody({
          id,
          type: BODY_TYPES.DYNAMIC_OBJECT,
          x: -3.5 + i * 2.2,
          y: 5.0 + i * 0.8,
          z: 0,
          shape: SHAPES.SPHERE,
          radius: 0.55,
          density: 1.0,
          restitution,
          sFriction: 0.0,
          kFriction: 0.0,
          canSleep: false,
        });
        ctx.registerVisual({
          bodyId: id,
          shape: "sphere",
          radius: 0.55,
          colorIndex: i % 3,
        });
      }
      for (let i = 0; i < 2; i++) {
        const id = 20 + i;
        const [qx, qy, qz, qw] = quatFromAxisAngle(
          0.4,
          0.2,
          0.9,
          0.45 + i * 0.3,
        );
        world.createBody({
          id,
          type: BODY_TYPES.DYNAMIC_OBJECT,
          x: 1.5 + i * 2.4,
          y: 4.8 + i * 0.6,
          z: 0,
          qx,
          qy,
          qz,
          qw,
          shape: SHAPES.BOX,
          width: 1.4,
          height: 0.7,
          depth: 0.8,
          density: 1.0,
          restitution,
          sFriction: 0.0,
          kFriction: 0.0,
          canSleep: false,
        });
        ctx.registerVisual({
          bodyId: id,
          shape: "box",
          size: [1.4, 0.7, 0.8],
          colorIndex: (i + 1) % 3,
        });
      }
      ctx.setMeta("primaryBodyId", 20);
    } else {
      const [qx, qy, qz, qw] = cppEulerXYZToQuat(0.4, -0.3, 0.55);
      world.createBody({
        id: 2,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        x: 0,
        y: dropHeight,
        z: 0,
        qx,
        qy,
        qz,
        qw,
        wx: 2.0 * spinScale,
        wy: 3.0 * spinScale,
        wz: -1.5 * spinScale,
        shape: SHAPES.BOX,
        width: 1.4,
        height: 0.5,
        depth: 0.9,
        density: 1.0,
        restitution,
        sFriction: 0.0,
        kFriction: 0.0,
        canSleep: false,
      });
      ctx.registerVisual({
        bodyId: 2,
        shape: "box",
        size: [1.4, 0.5, 0.9],
        colorIndex: 0,
      });
      ctx.setMeta("primaryBodyId", 2);
    }

    const e0 = computeEnergyBreakdown(world, Math.abs(gravity)).totalEnergyJ;
    ctx.setMeta("gravityY", gravity);
    ctx.setMeta("hasKrb", hasKrb);
    ctx.setMeta("initialEnergyJ", e0);
    ctx.setMeta("peakEnergyRatio", 1.0);
    ctx.setMeta("minEnergyRatio", 1.0);
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const { world } = ctx;
    const gravityY = ctx.getMeta<number>("gravityY") ?? -9.81;
    const initialEnergyJ = ctx.getMeta<number>("initialEnergyJ") ?? 1;
    const primaryId = ctx.getMeta<number>("primaryBodyId") ?? 2;

    const e = computeEnergyBreakdown(world, Math.abs(gravityY));
    const energyRatio =
      initialEnergyJ > 1e-8 ? e.totalEnergyJ / initialEnergyJ : 1.0;

    const prevPeak = ctx.getMeta<number>("peakEnergyRatio") ?? energyRatio;
    const prevMin = ctx.getMeta<number>("minEnergyRatio") ?? energyRatio;
    const peakEnergyRatio = Math.max(prevPeak, energyRatio);
    const minEnergyRatio = Math.min(prevMin, energyRatio);
    ctx.setMeta("peakEnergyRatio", peakEnergyRatio);
    ctx.setMeta("minEnergyRatio", minEnergyRatio);

    const primary = world.getBodyById(primaryId);
    const boxY = primary ? primary.y : 0;
    const angSpeedRadS = primary
      ? Math.hypot(primary.wx, primary.wy, primary.wz)
      : 0;

    return {
      keLinJ: e.keLinJ,
      keRotJ: e.keRotJ,
      peJ: e.peJ,
      totalEnergyJ: e.totalEnergyJ,
      initialEnergyJ,
      energyRatio,
      peakEnergyRatio,
      minEnergyRatio,
      boxY,
      angSpeedRadS,
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
  ): InvariantResult[] {
    const results: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];
    const layout = String(ctx.params.layout ?? "single");
    const targetStep = layout === "quad" ? 360 : 450;

    if (step === targetStep) {
      const peakRatio = measurements.peakEnergyRatio ?? 1;
      const minRatio = measurements.minEnergyRatio ?? 1;
      const primaryId = ctx.getMeta<number>("primaryBodyId") ?? 2;

      results.push({
        id: "peak-energy-ratio",
        label: "Peak energy conservation ratio (E_peak / E_0)",
        passed: peakRatio <= 1.03,
        step,
        observed: peakRatio,
        expected: "<= 1.03",
        bodyId: peakRatio > 1.03 ? primaryId : undefined,
      });

      results.push({
        id: "min-energy-ratio",
        label: "Minimum retained energy ratio (E_min / E_0)",
        passed: minRatio > 0.65,
        step,
        observed: minRatio,
        expected: "> 0.65",
        bodyId: minRatio <= 0.65 ? primaryId : undefined,
      });
    }

    return results;
  },
};
