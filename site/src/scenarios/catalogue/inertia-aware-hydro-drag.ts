import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite } from "../metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "../types.js";

const DEFAULT_PARAMS = {
  angularDrag: 3.0,
  initialSpinRadS: 5.0,
} as const;

export const inertiaAwareHydroDragScenario: ScenarioDefinition = {
  id: "inertia-aware-hydro-drag",
  revision: 1,
  title: "Inertia-Aware Hydrodynamic Drag",
  summary:
    "Two fully submerged spinning boxes with a 4× linear size ratio (1024× inertia ratio) decay angular speed at identical inertia-scaled rates.",
  category: "buoyancy",
  tags: ["buoyancy", "hydrodynamic-drag", "inertia", "fluids"],
  learningObjective:
    "Verify that hydrodynamic angular drag scales torque by the world inertia tensor (τ = -(I_world · ω) · k) so decay rate is independent of body scale.",
  failureSignature:
    "Using scalar mass or unscaled angular damping makes the small box stop almost instantly while the 4× larger box barely slows down.",
  requiredCapabilities: ["rigid-body-3d", "buoyancy"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "angularDrag",
      label: "Angular hydro drag",
      type: "number",
      unit: "1/s",
      default: DEFAULT_PARAMS.angularDrag,
      min: 0.5,
      max: 8.0,
      step: 0.5,
    },
    {
      key: "initialSpinRadS",
      label: "Initial spin ω_y",
      type: "number",
      unit: "rad/s",
      default: DEFAULT_PARAMS.initialSpinRadS,
      min: 1.0,
      max: 12.0,
      step: 0.5,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (4× Size Ratio · Drag 3.0)",
      description:
        "Matches InertiaAwareHydrodynamicAngularDrag across 45 steps.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 45,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "high-viscosity",
      label: "High Angular Drag (6.0)",
      description: "Stronger hydrodynamic damping on both bodies.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 60,
      params: { angularDrag: 6.0, initialSpinRadS: 8.0 },
      isReference: false,
    },
  ],

  camera: {
    id: "front",
    label: "Submerged Pair",
    projection: "perspective",
    position: [0, 3.2, 9.5],
    target: [0, 0, 0],
    fov: 44,
  },
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: true,
    jointAnchors: false,
    sleepingState: false,
    waterPlane: true,
  },
  sourceFiles: ["site/src/scenarios/catalogue/inertia-aware-hydro-drag.ts"],
  docLinks: [{ label: "Hydrodynamic Drag & Buoyancy", href: "docs/?doc=fluids" }],
  relatedTests: [
    "cpp/tests/phase_d_fluids_fidelity_tests.cpp::InertiaAwareHydrodynamicAngularDrag",
  ],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const angDrag = Number(params.angularDrag ?? 3.0);
    const spin = Number(params.initialSpinRadS ?? 5.0);

    world.setTimeStep(ctx.dt);
    world.setGravity(0, 0, 0);
    world.setWater({
      surfacePoint: { x: 0, y: 4.0, z: 0 },
      normal: { x: 0, y: 1, z: 0 },
      density: 1000,
      drag: true,
    });

    const smallBox = world.createBody({
      id: 10,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: -3.0,
      y: 0,
      z: 0,
      wy: spin,
      shape: SHAPES.BOX,
      width: 0.5,
      height: 0.5,
      depth: 0.5,
      density: 1000,
      canSleep: false,
    });
    smallBox.setBuoyancy({ linearDrag: 0, angularDrag: angDrag });
    ctx.registerVisual({ bodyId: 10, shape: "box", size: [0.5, 0.5, 0.5], colorIndex: 0 });

    const bigBox = world.createBody({
      id: 11,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: 2.5,
      y: 0,
      z: 0,
      wy: spin,
      shape: SHAPES.BOX,
      width: 2.0,
      height: 2.0,
      depth: 2.0,
      density: 1000,
      canSleep: false,
    });
    bigBox.setBuoyancy({ linearDrag: 0, angularDrag: angDrag });
    ctx.registerVisual({ bodyId: 11, shape: "box", size: [2.0, 2.0, 2.0], colorIndex: 2 });
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const s = ctx.world.getBodyById(10);
    const b = ctx.world.getBodyById(11);
    const sw = s ? s.wy : 0;
    const bw = b ? b.wy : 0;
    return {
      smallWyRadS: sw,
      bigWyRadS: bw,
      decayDifferenceRadS: Math.abs(sw - bw),
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
  ): InvariantResult[] {
    const results: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];
    if (step === 45) {
      results.push({
        id: "scale-invariant-hydro-decay",
        label: "Small vs 4× large box spin decay parity",
        passed:
          (measurements.smallWyRadS ?? 0) > 0.1 &&
          (measurements.smallWyRadS ?? 99) < 3.0 &&
          (measurements.decayDifferenceRadS ?? 9) < 0.05,
        step,
        observed: measurements.decayDifferenceRadS ?? 9,
        expected: "< 0.05 rad/s difference",
        unit: "rad/s",
      });
    }
    return results;
  },
};
