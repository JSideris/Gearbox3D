import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite } from "../metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "../types.js";

const DEFAULT_PARAMS = {
  windSpeedMps: 12.0,
  airDensity: 1.225,
} as const;

export const airGridWindShearScenario: ScenarioDefinition = {
  id: "air-grid-wind-shear",
  revision: 1,
  title: "AirGrid3D Wind Shear & Drag Panels",
  summary:
    "Spatially varying 3D AirGrid3D shear layers blowing left/right spheres in opposite directions while spinning an offset DragSurface3D anemometer paddle.",
  category: "aerodynamics",
  tags: ["aerodynamics", "air-grid", "wind-shear", "drag-surfaces"],
  learningObjective:
    "Verify trilinear AirGrid3D sampling and off-center DragSurface3D torque generation.",
  failureSignature:
    "Ignoring spatial AirGrid3D indexing pushes both spheres in the same direction; zero drag panel torque fails to spin the paddle.",
  requiredCapabilities: ["rigid-body-3d", "aerodynamics"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "windSpeedMps",
      label: "Shear layer wind speed",
      type: "number",
      unit: "m/s",
      default: DEFAULT_PARAMS.windSpeedMps,
      min: 2,
      max: 30,
      step: 2,
    },
    {
      key: "airDensity",
      label: "Air density",
      type: "number",
      unit: "kg/m^3",
      default: DEFAULT_PARAMS.airDensity,
      min: 0.2,
      max: 2.5,
      step: 0.1,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (±12 m/s Wind Shear)",
      description:
        "Matches AerodynamicsDragShearGliderPitchStabilityAndAirGrid3D across 45 steps.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 45,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "gale-shear",
      label: "Gale Shear (±24 m/s)",
      description: "High-speed opposing wind shear.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 60,
      params: { windSpeedMps: 24.0, airDensity: 1.225 },
      isReference: false,
    },
  ],

  camera: {
    id: "front",
    label: "Shear Tunnel",
    projection: "perspective",
    position: [0, 4.5, 13.5],
    target: [0, 0.5, 0],
    fov: 44,
  },
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: true,
    jointAnchors: false,
    sleepingState: false,
    waterPlane: false,
  },
  sourceFiles: ["site/src/scenarios/catalogue/air-grid-wind-shear.ts"],
  docLinks: [{ label: "3D Atmosphere & Drag Surfaces", href: "docs/?doc=fluids" }],
  relatedTests: [
    "cpp/tests/phase_d_fluids_fidelity_tests.cpp::AerodynamicsDragShearGliderPitchStabilityAndAirGrid3D",
  ],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const wind = Number(params.windSpeedMps ?? 12.0);
    const rho = Number(params.airDensity ?? 1.225);

    world.setTimeStep(ctx.dt);
    world.setGravity(0, 0, 0);

    // 2x2x2 AirGrid3D covering [-5, 5]^3: ix=0 -> +wind X, ix=1 -> -wind X
    const samples = new Float32Array(2 * 2 * 2 * 4);
    for (let iz = 0; iz < 2; iz++) {
      for (let iy = 0; iy < 2; iy++) {
        for (let ix = 0; ix < 2; ix++) {
          const base = (iz * 4 + iy * 2 + ix) * 4;
          samples[base + 0] = ix === 0 ? wind : -wind;
          samples[base + 1] = 0;
          samples[base + 2] = 0;
          samples[base + 3] = rho;
        }
      }
    }
    world.setAirGrid({
      nx: 2,
      ny: 2,
      nz: 2,
      origin: { x: -5, y: -5, z: -5 },
      spacing: 10.0,
      samples,
    });

    const leftBall = world.createBody({
      id: 10,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: -4.2,
      y: 1.5,
      z: -1.2,
      shape: SHAPES.SPHERE,
      radius: 0.55,
      density: 5.0,
      canSleep: false,
    });
    leftBall.setAerodynamics({ cd: 1.0 });
    ctx.registerVisual({ bodyId: 10, shape: "sphere", radius: 0.55, colorIndex: 0 });

    const rightBall = world.createBody({
      id: 11,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: 4.2,
      y: 1.5,
      z: 1.2,
      shape: SHAPES.SPHERE,
      radius: 0.55,
      density: 5.0,
      canSleep: false,
    });
    rightBall.setAerodynamics({ cd: 1.0 });
    ctx.registerVisual({ bodyId: 11, shape: "sphere", radius: 0.55, colorIndex: 2 });

    // Anemometer paddle in the +wind half with an offset DragSurface3D panel at local (0, 0, 1.2)
    const paddle = world.createBody({
      id: 12,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: -3.5,
      y: -1.5,
      z: 0,
      shape: SHAPES.BOX,
      width: 0.3,
      height: 0.8,
      depth: 2.6,
      density: 1.0,
      canSleep: false,
    });
    paddle.setDragSurfaces(
      1.2,
      [
        {
          localCenter: { x: 0, y: 0, z: 1.1 },
          localNormal: { x: -1, y: 0, z: 0 },
          area: 1.2,
        },
        {
          localCenter: { x: 0, y: 0, z: 1.1 },
          localNormal: { x: 1, y: 0, z: 0 },
          area: 1.2,
        },
      ],
      0.1,
    );
    ctx.registerVisual({ bodyId: 12, shape: "box", size: [0.3, 0.8, 2.6], colorIndex: 1 });
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const left = ctx.world.getBodyById(10);
    const right = ctx.world.getBodyById(11);
    const paddle = ctx.world.getBodyById(12);
    return {
      leftVxMps: left ? left.vx : 0,
      rightVxMps: right ? right.vx : 0,
      paddleWyRadS: paddle ? paddle.wy : 0,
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
        id: "opposing-wind-shear",
        label: "Opposing AirGrid3D shear accelerates spheres oppositely",
        passed:
          (measurements.leftVxMps ?? 0) > 0.5 &&
          (measurements.rightVxMps ?? 0) < -0.5,
        step,
        observed: (measurements.leftVxMps ?? 0) - (measurements.rightVxMps ?? 0),
        expected: "leftVx > 0.5 & rightVx < -0.5 m/s",
        unit: "m/s",
      });
      results.push({
        id: "drag-panel-torque",
        label: "Offset DragSurface3D panel induces spin",
        passed: Math.abs(measurements.paddleWyRadS ?? 0) > 0.25,
        step,
        observed: Math.abs(measurements.paddleWyRadS ?? 0),
        expected: "> 0.25 rad/s",
        unit: "rad/s",
        bodyId: 12,
      });
    }
    return results;
  },
};
