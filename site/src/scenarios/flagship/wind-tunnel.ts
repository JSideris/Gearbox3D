import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite, quatFromAxisAngle } from "../metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "../types.js";

const DEFAULT_PARAMS = {
  windSpeedMps: 18.0,
  angleOfAttackDeg: 8.0,
  airDensity: 1.225,
} as const;

const AIRFOIL_POLAR = [
  { alpha: -0.35, cl: -0.75, cd: 0.14 },
  { alpha: -0.17, cl: -0.95, cd: 0.04 },
  { alpha: 0.0, cl: 0.2, cd: 0.015 },
  { alpha: 0.14, cl: 1.05, cd: 0.032 },
  { alpha: 0.24, cl: 1.38, cd: 0.075 },
  { alpha: 0.35, cl: 0.85, cd: 0.28 },
  { alpha: 0.55, cl: 0.6, cd: 0.55 },
];

export const windTunnelScenario: ScenarioDefinition = {
  id: "wind-tunnel",
  revision: 1,
  title: "3D Wind Tunnel & Airfoil Lift/Drag Balance",
  summary:
    "Flagship aerodynamics laboratory: a laminar AirGrid3D test section suspending a LiftingSurface3D airfoil on a vertical heave-balance spring alongside comparative bluff and streamlined DragSurface3D test probes.",
  category: "flagship",
  tags: [
    "flagship",
    "aerodynamics",
    "wind-tunnel",
    "air-grid",
    "lifting-surface",
    "drag-surface",
    "fluids",
  ],
  learningObjective:
    "Measure aerodynamic lift generation vs. angle of attack, stall drag rise, and bluff-vs-streamlined drag separation inside a 3D AirGrid3D velocity field.",
  requiredCapabilities: [
    "rigid-body-3d",
    "aerodynamics",
    "joints-slider",
    "joints-spring",
  ],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "windSpeedMps",
      label: "Tunnel airflow speed",
      type: "number",
      unit: "m/s",
      default: DEFAULT_PARAMS.windSpeedMps,
      min: 0,
      max: 36,
      step: 2,
    },
    {
      key: "angleOfAttackDeg",
      label: "Airfoil angle of attack",
      type: "number",
      unit: "deg",
      default: DEFAULT_PARAMS.angleOfAttackDeg,
      min: -10,
      max: 26,
      step: 2,
    },
    {
      key: "airDensity",
      label: "Air density ρ",
      type: "number",
      unit: "kg/m³",
      default: DEFAULT_PARAMS.airDensity,
      min: 0.4,
      max: 2.2,
      step: 0.1,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (18 m/s, α = 8°)",
      description:
        "Attached laminar flow generating clean positive lift on the heave balance while separating bluff vs. streamlined probes.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 300,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "high-alpha-stall",
      label: "High-α Stall Regime (22°)",
      description:
        "Pushes the airfoil past peak Cl into post-stall high-drag flow.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 300,
      params: { ...DEFAULT_PARAMS, angleOfAttackDeg: 22.0 },
      isReference: false,
    },
    {
      id: "high-speed-gust",
      label: "High-Speed Test (28 m/s)",
      description:
        "Higher dynamic pressure q = ½ρV² amplifies lift deflection and probe drift.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 300,
      params: { ...DEFAULT_PARAMS, windSpeedMps: 28.0 },
      isReference: false,
    },
    {
      id: "zero-wind-baseline",
      label: "Zero-Wind Baseline (0 m/s)",
      description:
        "Static tunnel control showing pure gravitational rest equilibrium with zero aerodynamic lift.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 300,
      params: { ...DEFAULT_PARAMS, windSpeedMps: 0.0 },
      isReference: false,
    },
  ],

  camera: {
    id: "test-section",
    label: "Test Section 3/4",
    projection: "perspective",
    position: [4.5, 4.8, 11.5],
    target: [0.5, 2.8, 0],
    fov: 44,
  },
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: true,
    jointAnchors: true,
    aerodynamics: true,
  },
  sourceFiles: ["site/src/scenarios/flagship/wind-tunnel.ts"],
  docLinks: [
    { label: "3D Atmosphere & Aerodynamics", href: "docs/?doc=fluids" },
    { label: "Buoyancy & Aerodynamics Research", href: "research/?article=3d-buoyancy-and-aerodynamics" },
  ],
  relatedTests: ["cpp/tests/phase_d_fluids_fidelity_tests.cpp"],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const wind = Number(params.windSpeedMps ?? DEFAULT_PARAMS.windSpeedMps);
    const alphaDeg = Number(params.angleOfAttackDeg ?? DEFAULT_PARAMS.angleOfAttackDeg);
    const rho = Number(params.airDensity ?? DEFAULT_PARAMS.airDensity);

    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setVelocityIterations(10);
    world.setPositionIterations(4);

    // 4x3x3 AirGrid3D spanning x in [-6, 12], y in [0, 8], z in [-6, 6]
    const nx = 4;
    const ny = 3;
    const nz = 3;
    const samples = new Float32Array(nx * ny * nz * 4);
    for (let iz = 0; iz < nz; iz++) {
      for (let iy = 0; iy < ny; iy++) {
        for (let ix = 0; ix < nx; ix++) {
          const base = (iz * ny * nx + iy * nx + ix) * 4;
          // Mild boundary-layer taper at floor (iy=0)
          const factor = iy === 0 ? 0.78 : 1.0;
          samples[base + 0] = wind * factor;
          samples[base + 1] = 0;
          samples[base + 2] = 0;
          samples[base + 3] = rho;
        }
      }
    }
    world.setAirGrid({
      nx,
      ny,
      nz,
      origin: { x: -6, y: 0, z: -6 },
      spacing: 4.5,
      samples,
    });

    // Wind tunnel floor & frame anchor
    const floor = world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      shape: SHAPES.BOX,
      x: 2,
      y: -0.25,
      z: 0,
      width: 24,
      height: 0.5,
      depth: 10,
      sFriction: 0.6,
      kFriction: 0.5,
    });
    ctx.registerVisual({
      bodyId: 1,
      shape: "box",
      size: [24, 0.5, 10],
      colorHex: 0x334155,
    });

    // Airfoil mounted on vertical heave balance (SliderJoint + SpringJoint)
    // Wind blows +X, so wing nose faces -X; -alphaRad around Z pitches nose UP into the +X wind.
    const alphaRad = (alphaDeg * Math.PI) / 180;
    const qWing = quatFromAxisAngle(0, 0, 1, -alphaRad);
    const wingBaseY = 3.0;
    const wing = world.createBody({
      id: 10,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      shape: SHAPES.BOX,
      x: 0,
      y: wingBaseY,
      z: 0,
      qx: qWing[0],
      qy: qWing[1],
      qz: qWing[2],
      qw: qWing[3],
      width: 1.4,
      height: 0.14,
      depth: 2.6,
      mass: 2.0,
      canSleep: false,
      linearDamping: 0.3,
      aerodynamics: { cd: 0.04, referenceArea: 0.3 },
    });
    wing.setLiftingSurfaces([
      {
        localCenter: { x: 0, y: 0, z: 0 },
        localChordAxis: { x: -1, y: 0, z: 0 },
        localNormalAxis: { x: 0, y: 1, z: 0 },
        area: 2.4,
        polar: AIRFOIL_POLAR,
      },
    ]);
    ctx.registerVisual({
      bodyId: 10,
      shape: "box",
      size: [1.4, 0.14, 2.6],
      colorHex: 0x38bdf8,
    });

    world.createSliderJoint(floor, wing, {
      worldAnchor: { x: 0, y: wingBaseY, z: 0 },
      worldAxis: { x: 0, y: 1, z: 0 },
      enableLimit: true,
      lowerTranslation: -1.4,
      upperTranslation: 2.4,
    });
    world.createSpringJoint(floor, wing, {
      anchorA: { x: -2, y: 0.25, z: 0 },
      anchorB: { x: 0, y: 0, z: 0 },
      length: wingBaseY,
      frequencyHz: 1.6,
      dampingRatio: 0.7,
    });

    // Bluff plate probe (high Cd = 1.28) vs streamlined probe (low Cd = 0.08) on horizontal tracks
    const bluff = world.createBody({
      id: 20,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      shape: SHAPES.BOX,
      x: -2.0,
      y: 2.2,
      z: -2.8,
      width: 0.2,
      height: 1.0,
      depth: 1.0,
      mass: 2.0,
      gscale: 0,
      canSleep: false,
      aerodynamics: { cd: 1.28, referenceArea: 1.0 },
    });
    bluff.setDragSurfaces(1.28, [
      {
        localCenter: { x: 0, y: 0, z: 0 },
        localNormal: { x: -1, y: 0, z: 0 },
        area: 1.0,
      },
    ]);
    ctx.registerVisual({
      bodyId: 20,
      shape: "box",
      size: [0.2, 1.0, 1.0],
      colorHex: 0xf43f5e,
    });
    world.createSpringJoint(floor, bluff, {
      anchorA: { x: -4.0, y: 2.45, z: -2.8 },
      anchorB: { x: 0, y: 0, z: 0 },
      length: 0,
      frequencyHz: 0.9,
      dampingRatio: 0.65,
    });

    const streamlined = world.createBody({
      id: 21,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      shape: SHAPES.CAPSULE,
      x: -2.0,
      y: 2.2,
      z: 2.8,
      qx: 0,
      qy: 0,
      qz: Math.SQRT1_2,
      qw: Math.SQRT1_2,
      radius: 0.35,
      halfHeight: 0.65,
      mass: 2.0,
      gscale: 0,
      canSleep: false,
      aerodynamics: { cd: 0.09, referenceArea: 0.38 },
    });
    ctx.registerVisual({
      bodyId: 21,
      shape: "capsule",
      radius: 0.35,
      halfHeight: 0.65,
      colorHex: 0x34d399,
    });
    world.createSpringJoint(floor, streamlined, {
      anchorA: { x: -4.0, y: 2.45, z: 2.8 },
      anchorB: { x: 0, y: 0, z: 0 },
      length: 0,
      frequencyHz: 0.9,
      dampingRatio: 0.65,
    });

    ctx.setMeta("wingBaseY", wingBaseY);
    ctx.setMeta("windSpeed", wind);
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const wing = ctx.world.getBodyById(10);
    const bluff = ctx.world.getBodyById(20);
    const streamlined = ctx.world.getBodyById(21);
    const wingBaseY = ctx.getMeta<number>("wingBaseY") ?? 3.0;
    return {
      airfoilHeaveY: wing ? wing.y - wingBaseY : 0,
      airfoilY: wing?.y ?? 0,
      bluffDragDisplacementX: bluff ? bluff.x - -2.0 : 0,
      streamlinedDragDisplacementX: streamlined ? streamlined.x - -2.0 : 0,
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    m: Record<string, number>,
  ): InvariantResult[] {
    const invs: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];
    const wind = ctx.getMeta<number>("windSpeed") ?? 18.0;
    if (step >= 180 && wind >= 10) {
      invs.push({
        id: "airfoil-lift-positive",
        label: "Airfoil generates measurable upward lift",
        passed: (m.airfoilY ?? 0) > 2.8,
        step,
        observed: m.airfoilY ?? 0,
        expected: "> 2.8 m",
        unit: "m",
      });
      invs.push({
        id: "bluff-exceeds-streamlined",
        label: "Bluff plate drag deflection exceeds streamlined probe",
        passed:
          (m.bluffDragDisplacementX ?? 0) >
          (m.streamlinedDragDisplacementX ?? 0) + 0.25,
        step,
        observed:
          (m.bluffDragDisplacementX ?? 0) -
          (m.streamlinedDragDisplacementX ?? 0),
        expected: "> 0.25 m",
        unit: "m",
      });
    }
    return invs;
  },
};
