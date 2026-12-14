import { BODY_TYPES, SHAPES } from "../../../typescript/src/constants.js";
import { checkAllBodiesFinite, quatFromAxisAngle } from "./metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "./types.js";

const DEFAULT_PARAMS = {
  trimDeg: 2.9,
  launchSpeed: 10.5,
  windX: 0.0,
  windZ: 0.0,
  airDensity: 1.225,
  wingArea: 2.0,
} as const;

const WING_POLAR = [
  { alpha: -0.35, cl: -0.9, cd: 0.14 },
  { alpha: -0.15, cl: -0.5, cd: 0.04 },
  { alpha: 0.0, cl: 0.25, cd: 0.022 },
  { alpha: 0.14, cl: 1.05, cd: 0.045 },
  { alpha: 0.28, cl: 1.25, cd: 0.11 },
  { alpha: 0.5, cl: 0.65, cd: 0.35 },
];

const TAIL_POLAR = [
  { alpha: -0.35, cl: -1.0, cd: 0.12 },
  { alpha: -0.15, cl: -0.65, cd: 0.035 },
  { alpha: 0.0, cl: 0.0, cd: 0.02 },
  { alpha: 0.15, cl: 0.65, cd: 0.035 },
  { alpha: 0.35, cl: 1.0, cd: 0.12 },
];

export const gliderScenario: ScenarioDefinition = {
  id: "glider",
  revision: 1,
  title: "Aerodynamic Glider",
  summary:
    "Compound 3D glider with main wing and tailplane lifting-surface polars achieving trimmed gliding flight through uniform wind.",
  category: "aerodynamics",
  tags: ["aerodynamics", "lift", "drag", "compound", "canonical"],
  learningObjective:
    "Explore lifting-surface polars, longitudinal tail stability, trim angle, and headwind effects in 3D aerodynamics.",
  requiredCapabilities: ["rigid-body-3d", "aerodynamics"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "trimDeg",
      label: "Initial pitch trim",
      type: "number",
      unit: "deg",
      default: DEFAULT_PARAMS.trimDeg,
      min: -10,
      max: 25,
      step: 0.5,
    },
    {
      key: "launchSpeed",
      label: "Launch speed",
      type: "number",
      unit: "m/s",
      default: DEFAULT_PARAMS.launchSpeed,
      min: 3.0,
      max: 22.0,
      step: 0.5,
    },
    {
      key: "windX",
      label: "Headwind / Tailwind X",
      type: "number",
      unit: "m/s",
      default: DEFAULT_PARAMS.windX,
      min: -12.0,
      max: 12.0,
      step: 0.5,
    },
    {
      key: "windZ",
      label: "Crosswind Z",
      type: "number",
      unit: "m/s",
      default: DEFAULT_PARAMS.windZ,
      min: -10.0,
      max: 10.0,
      step: 0.5,
    },
    {
      key: "airDensity",
      label: "Air density",
      type: "number",
      unit: "kg/m^3",
      default: DEFAULT_PARAMS.airDensity,
      min: 0.0,
      max: 2.5,
      step: 0.05,
    },
    {
      key: "wingArea",
      label: "Main wing area",
      type: "number",
      unit: "m^2",
      default: DEFAULT_PARAMS.wingArea,
      min: 0.5,
      max: 4.0,
      step: 0.1,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (Trimmed Glide)",
      description:
        "Migrated aerodynamic glider from examples/showcase.html achieving sustained trimmed glide.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 240,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "headwind",
      label: "Headwind (-4 m/s)",
      description:
        "Adds a 4 m/s headwind increasing dynamic pressure and lift.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 240,
      params: { ...DEFAULT_PARAMS, windX: -4.0 },
      isReference: false,
    },
    {
      id: "nose-up-stall",
      label: "Nose-Up Stall (18° trim)",
      description:
        "High initial pitch angle demonstrating stall drop and recovery oscillation.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 240,
      params: { ...DEFAULT_PARAMS, trimDeg: 18.0 },
      isReference: false,
    },
  ],

  camera: {
    id: "glide-wide",
    label: "Glide Profile",
    projection: "perspective",
    position: [6.0, 8.5, 22.0],
    target: [6.0, 4.5, 0],
    fov: 46,
  },
  cameraPresets: [
    {
      id: "glide-wide",
      label: "Glide Profile",
      projection: "perspective",
      position: [6.0, 8.5, 22.0],
      target: [6.0, 4.5, 0],
      fov: 46,
    },
    {
      id: "chase-rear",
      label: "Chase Angle",
      projection: "perspective",
      position: [-12.0, 8.2, 6.5],
      target: [0, 5.5, 0],
      fov: 45,
    },
  ],
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: true,
    jointAnchors: false,
    sleepingState: false,
    waterPlane: false,
  },
  sourceFiles: ["site/src/scenarios/glider.ts"],
  docLinks: [{ label: "Aerodynamics & Lifting Surfaces", href: "docs/?doc=fluids" }],
  relatedTests: ["site/tests/phase2-headless.test.mjs"],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const trimDeg = Number(params.trimDeg ?? 2.9);
    const launchSpeed = Number(params.launchSpeed ?? 10.5);
    const windX = Number(params.windX ?? 0.0);
    const windZ = Number(params.windZ ?? 0.0);
    const airDensity = Number(params.airDensity ?? 1.225);
    const wingArea = Number(params.wingArea ?? 2.0);

    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setAir({
      density: airDensity,
      velocity: { x: windX, y: 0, z: windZ },
    });

    // Ground plane (id: 1)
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
      sFriction: 0.7,
      kFriction: 0.6,
      restitution: 0.1,
    });
    ctx.registerVisual({
      bodyId: 1,
      shape: "plane",
      hiddenInShowcase: true,
    });

    const startX = -5.5;
    const pitchRad = (trimDeg * Math.PI) / 180;
    const [qx, qy, qz, qw] = quatFromAxisAngle(0, 0, 1, pitchRad);
    const glider = world.createBody({
      id: 10,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: startX,
      y: 6.5,
      z: 0,
      vx: launchSpeed,
      vy: 0,
      vz: 0,
      qx,
      qy,
      qz,
      qw,
      fixtures: [
        // Fuselage
        {
          shape: SHAPES.BOX,
          localX: 0,
          localY: 0,
          localZ: 0,
          width: 2.6,
          height: 0.22,
          depth: 0.26,
          density: 4.0,
        },
        // Main wing
        {
          shape: SHAPES.BOX,
          localX: 0.1,
          localY: 0.06,
          localZ: 0,
          width: 0.55,
          height: 0.06,
          depth: 3.6,
          density: 1.2,
        },
        // Rear horizontal stabilizer tailplane
        {
          shape: SHAPES.BOX,
          localX: -1.15,
          localY: 0.08,
          localZ: 0,
          width: 0.32,
          height: 0.05,
          depth: 1.3,
          density: 1.0,
        },
      ],
      canSleep: false,
    });

    glider.setLiftingSurfaces([
      {
        localCenter: { x: 0.08, y: 0.06, z: 0 },
        localChordAxis: { x: 1, y: 0, z: 0 },
        localNormalAxis: { x: 0, y: 1, z: 0 },
        area: wingArea,
        polar: WING_POLAR,
      },
      {
        localCenter: { x: -1.15, y: 0.08, z: 0 },
        localChordAxis: { x: 1, y: 0, z: 0 },
        localNormalAxis: { x: 0, y: 1, z: 0 },
        area: 0.5,
        polar: TAIL_POLAR,
      },
    ]);

    ctx.registerVisual({
      bodyId: 10,
      shape: "compound",
      colorIndex: 0,
    });

    ctx.setMeta("startX", startX);
    ctx.setMeta("air", { density: airDensity, velocity: [windX, 0, windZ] });
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const glider = ctx.world.getBodyById(10);
    const startX = ctx.getMeta<number>("startX") ?? -5.5;
    const airMeta = ctx.getMeta<{
      density: number;
      velocity: [number, number, number];
    }>("air") ?? { density: 1.225, velocity: [0, 0, 0] };

    if (!glider) {
      return {
        altitudeM: 0,
        rangeM: 0,
        pitchDeg: 0,
        airspeedMps: 0,
        vyMps: 0,
        aeroForceY: 0,
        aeroForceX: 0,
        liftToDrag: 0,
      };
    }

    const altitudeM = glider.y;
    const rangeM = glider.x - startX;
    // Rotate local +X chord axis to world space for pitch angle
    const { qx, qy, qz, qw } = glider;
    const fwdX = 1 - 2 * (qy * qy + qz * qz);
    const fwdY = 2 * (qx * qy + qw * qz);
    const pitchDeg = (Math.atan2(fwdY, fwdX) * 180) / Math.PI;

    const rvx = glider.vx - airMeta.velocity[0];
    const rvy = glider.vy - airMeta.velocity[1];
    const rvz = glider.vz - airMeta.velocity[2];
    const airspeedMps = Math.hypot(rvx, rvy, rvz);

    // Body fx/fy hold applied aerodynamic forces (gravity is integrated separately)
    const aeroForceX = glider.fx;
    const aeroForceY = glider.fy;
    const dragMag = Math.abs(aeroForceX);
    const liftToDrag = dragMag > 1e-4 ? aeroForceY / dragMag : 0;

    return {
      altitudeM,
      rangeM,
      pitchDeg,
      airspeedMps,
      vyMps: glider.vy,
      aeroForceY,
      aeroForceX,
      liftToDrag,
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
  ): InvariantResult[] {
    const results: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];
    const trimDeg = Number(ctx.params.trimDeg ?? 2.9);
    const airDensity = Number(ctx.params.airDensity ?? 1.225);

    if (step === 240 && trimDeg <= 10 && airDensity >= 0.8) {
      const rangeM = measurements.rangeM ?? 0;
      const altitudeM = measurements.altitudeM ?? 0;

      results.push({
        id: "glider-range",
        label: "Sustained glide horizontal range (> 15.0 m)",
        passed: rangeM > 15.0,
        step,
        observed: rangeM,
        expected: "> 15.0 m",
        unit: "m",
        bodyId: rangeM <= 15.0 ? 10 : undefined,
      });

      results.push({
        id: "glider-altitude",
        label: "Sustained glide altitude (> 1.5 m)",
        passed: altitudeM > 1.5,
        step,
        observed: altitudeM,
        expected: "> 1.5 m",
        unit: "m",
        bodyId: altitudeM <= 1.5 ? 10 : undefined,
      });
    }

    return results;
  },
};
