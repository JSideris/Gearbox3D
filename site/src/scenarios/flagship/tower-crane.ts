import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite } from "../metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "../types.js";

const DEFAULT_PARAMS = {
  slewSpeedRad: 0.65,
  trolleySpeedMps: 0.75,
  cargoMassKg: 45.0,
  cableLengthM: 3.2,
} as const;

export const towerCraneScenario: ScenarioDefinition = {
  id: "tower-crane",
  revision: 1,
  title: "Motorized Tower Crane & Slung Cargo Hoist",
  summary:
    "Flagship articulated machinery showcase: a motorized slewing HingeJoint jib, motorized SliderJoint trolley, and BallSocketJoint/DistanceJoint slung cargo hoist swinging a heavy load clear over a site barrier.",
  category: "flagship",
  tags: [
    "flagship",
    "crane",
    "hinge-joint",
    "slider-joint",
    "distance-joint",
    "ball-socket",
    "machinery",
  ],
  learningObjective:
    "Inspect multi-axis motorized constraints (slewing hinge + prismatic trolley) coupled to a heavy slung payload experiencing centrifugal and Coriolis pendulum swing.",
  requiredCapabilities: [
    "rigid-body-3d",
    "joints-hinge",
    "joints-slider",
    "joints-distance",
    "joints-ball-socket",
  ],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "slewSpeedRad",
      label: "Jib slew angular speed",
      type: "number",
      unit: "rad/s",
      default: DEFAULT_PARAMS.slewSpeedRad,
      min: 0.0,
      max: 2.0,
      step: 0.1,
    },
    {
      key: "trolleySpeedMps",
      label: "Trolley travel speed",
      type: "number",
      unit: "m/s",
      default: DEFAULT_PARAMS.trolleySpeedMps,
      min: -2.0,
      max: 2.0,
      step: 0.15,
    },
    {
      key: "cargoMassKg",
      label: "Cargo payload mass",
      type: "number",
      unit: "kg",
      default: DEFAULT_PARAMS.cargoMassKg,
      min: 10,
      max: 140,
      step: 10,
    },
    {
      key: "cableLengthM",
      label: "Hoist cable length",
      type: "number",
      unit: "m",
      default: DEFAULT_PARAMS.cableLengthM,
      min: 1.5,
      max: 4.8,
      step: 0.2,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (Controlled Slew + Trolley)",
      description:
        "Smooth 0.65 rad/s slewing and 0.75 m/s outward trolley motion lifting a 45 kg crate over the barrier.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 300,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "fast-slew-swing",
      label: "Fast Slew Swing (1.1 rad/s)",
      description:
        "Aggressive jib slewing drives large centrifugal outward pendulum deflection on the slung load.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 300,
      params: { ...DEFAULT_PARAMS, slewSpeedRad: 1.1 },
      isReference: false,
    },
    {
      id: "heavy-load",
      label: "Heavy Payload (120 kg)",
      description:
        "High mass-ratio cargo stressing hoist cable tension and slewing motor torque.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 300,
      params: { ...DEFAULT_PARAMS, cargoMassKg: 120.0 },
      isReference: false,
    },
    {
      id: "trolley-only",
      label: "Trolley Translation Only (0 rad/s Slew)",
      description:
        "Locks jib rotation and drives only the prismatic trolley along the boom.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 300,
      params: { ...DEFAULT_PARAMS, slewSpeedRad: 0.0, trolleySpeedMps: 1.2 },
      isReference: false,
    },
  ],

  camera: {
    id: "crane-overview",
    label: "Crane Yard 3/4",
    projection: "perspective",
    position: [10.5, 9.5, 13.5],
    target: [1.5, 4.5, 0],
    fov: 45,
  },
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: false,
    jointAnchors: true,
  },
  sourceFiles: ["site/src/scenarios/flagship/tower-crane.ts"],
  docLinks: [
    { label: "Joints & Motors", href: "docs/?doc=joints" },
    { label: "Rigid-Body Inertia & Compounds", href: "research/?article=rigid-body-inertia-and-compounds" },
  ],
  relatedTests: ["cpp/tests/phase_c_joints_tests.cpp"],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const slewSpeed = Number(params.slewSpeedRad ?? DEFAULT_PARAMS.slewSpeedRad);
    const trolleySpeed = Number(params.trolleySpeedMps ?? DEFAULT_PARAMS.trolleySpeedMps);
    const cargoMass = Number(params.cargoMassKg ?? DEFAULT_PARAMS.cargoMassKg);
    const cableLen = Number(params.cableLengthM ?? DEFAULT_PARAMS.cableLengthM);

    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setVelocitySubSteps(2);
    world.setVelocityIterations(14);
    world.setPositionIterations(5);

    // Ground & concrete site barrier
    world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      shape: SHAPES.PLANE,
      x: 0,
      y: 0,
      z: 0,
      nx: 0,
      ny: 1,
      nz: 0,
      sFriction: 0.7,
      kFriction: 0.6,
    });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x334155 });

    // Mast tower (fixed)
    const mast = world.createBody({
      id: 2,
      type: BODY_TYPES.FIXED_OBJECT,
      shape: SHAPES.BOX,
      x: 0,
      y: 4.0,
      z: 0,
      width: 0.9,
      height: 8.0,
      depth: 0.9,
      categoryBits: 0x0001,
      maskBits: 0x0001,
    });
    ctx.registerVisual({
      bodyId: 2,
      shape: "box",
      size: [0.9, 8.0, 0.9],
      colorHex: 0xf59e0b,
    });

    // Site barrier positioned beneath the slew arc
    world.createBody({
      id: 3,
      type: BODY_TYPES.FIXED_OBJECT,
      shape: SHAPES.BOX,
      x: 3.0,
      y: 1.0,
      z: -3.2,
      width: 3.0,
      height: 2.0,
      depth: 0.6,
    });
    ctx.registerVisual({
      bodyId: 3,
      shape: "box",
      size: [3.0, 2.0, 0.6],
      colorHex: 0x64748b,
    });

    // Slewing jib boom pivoted atop the mast
    const jib = world.createBody({
      id: 10,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      shape: SHAPES.BOX,
      x: 2.5,
      y: 8.35,
      z: 0,
      width: 10.5,
      height: 0.45,
      depth: 0.5,
      mass: 220,
      canSleep: false,
      categoryBits: 0x0002,
      maskBits: 0x0004,
    });
    ctx.registerVisual({
      bodyId: 10,
      shape: "box",
      size: [10.5, 0.45, 0.5],
      colorHex: 0xfbbf24,
    });

    world.createHingeJoint(mast, jib, {
      worldAnchor: { x: 0, y: 8.35, z: 0 },
      worldAxis: { x: 0, y: 1, z: 0 },
      enableMotor: true,
      motorSpeed: slewSpeed,
      maxMotorTorque: 18000,
    });

    // Motorized prismatic trolley sliding along jib local X
    const trolleyStartX = 2.8;
    const trolley = world.createBody({
      id: 11,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      shape: SHAPES.BOX,
      x: trolleyStartX,
      y: 7.85,
      z: 0,
      width: 0.7,
      height: 0.35,
      depth: 0.65,
      mass: 18,
      canSleep: false,
      categoryBits: 0x0002,
      maskBits: 0x0004,
    });
    ctx.registerVisual({
      bodyId: 11,
      shape: "box",
      size: [0.7, 0.35, 0.65],
      colorHex: 0x38bdf8,
    });

    world.createSliderJoint(jib, trolley, {
      worldAnchor: { x: trolleyStartX, y: 7.85, z: 0 },
      worldAxis: { x: 1, y: 0, z: 0 },
      enableLimit: true,
      lowerTranslation: -1.2,
      upperTranslation: 3.4,
      enableMotor: true,
      motorSpeed: trolleySpeed,
      maxMotorForce: 1500,
    });

    // Upper hoist link + slung cargo container
    const hookY = 7.85 - cableLen * 0.5;
    const hook = world.createBody({
      id: 12,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      shape: SHAPES.SPHERE,
      x: trolleyStartX,
      y: hookY,
      z: 0,
      radius: 0.18,
      mass: 4.0,
      canSleep: false,
      linearDamping: 0.05,
    });
    ctx.registerVisual({
      bodyId: 12,
      shape: "sphere",
      radius: 0.18,
      colorHex: 0x94a3b8,
    });

    const cargoY = 7.85 - cableLen;
    const cargo = world.createBody({
      id: 13,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      shape: SHAPES.BOX,
      x: trolleyStartX,
      y: cargoY,
      z: 0,
      width: 1.2,
      height: 0.9,
      depth: 1.0,
      mass: cargoMass,
      canSleep: false,
      linearDamping: 0.04,
      angularDamping: 0.08,
    });
    ctx.registerVisual({
      bodyId: 13,
      shape: "box",
      size: [1.2, 0.9, 1.0],
      colorHex: 0xf43f5e,
    });

    world.createDistanceJoint(trolley, hook, {
      anchorA: { x: 0, y: -0.18, z: 0 },
      anchorB: { x: 0, y: 0, z: 0 },
      length: cableLen * 0.5 - 0.18,
    });
    world.createDistanceJoint(hook, cargo, {
      anchorA: { x: 0, y: 0, z: 0 },
      anchorB: { x: 0, y: 0.45, z: 0 },
      length: Math.max(0.4, cableLen * 0.5 - 0.45),
    });

    ctx.setMeta("cableLen", cableLen);
    ctx.setMeta("slewSpeed", slewSpeed);
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const trolley = ctx.world.getBodyById(11);
    const cargo = ctx.world.getBodyById(13);
    const cableLen = ctx.getMeta<number>("cableLen") ?? 3.2;
    const dist =
      trolley && cargo
        ? Math.hypot(
            cargo.x - trolley.x,
            cargo.y - trolley.y,
            cargo.z - trolley.z,
          )
        : 0;
    const cargoRadiusXZ = cargo ? Math.hypot(cargo.x, cargo.z) : 0;
    const slewAngleRad = trolley ? Math.atan2(-trolley.z, trolley.x) : 0;
    return {
      slewAngleRad,
      trolleyRadiusM: trolley ? Math.hypot(trolley.x, trolley.z) : 0,
      cargoRadiusM: cargoRadiusXZ,
      cargoY: cargo?.y ?? 0,
      hoistSpanErrorM: Math.abs(dist - cableLen),
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    m: Record<string, number>,
  ): InvariantResult[] {
    const invs: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];
    const slewSpeed = ctx.getMeta<number>("slewSpeed") ?? 0.65;
    if (step >= 180) {
      invs.push({
        id: "cargo-clears-ground",
        label: "Slung cargo remains suspended above ground",
        passed: (m.cargoY ?? 0) > 2.0,
        step,
        observed: m.cargoY ?? 0,
        expected: "> 2.0 m",
        unit: "m",
      });
      if (slewSpeed > 0.2) {
        invs.push({
          id: "jib-slewed",
          label: "Crane jib rotated past 0.5 rad",
          passed: Math.abs(m.slewAngleRad ?? 0) > 0.5,
          step,
          observed: Math.abs(m.slewAngleRad ?? 0),
          expected: "> 0.5 rad",
          unit: "rad",
        });
      }
    }
    return invs;
  },
};
