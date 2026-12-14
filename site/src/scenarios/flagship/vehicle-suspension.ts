import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite, quatFromAxisAngle } from "../metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "../types.js";

const DEFAULT_PARAMS = {
  springFrequencyHz: 3.2,
  dampingRatio: 0.45,
  motorSpeedRad: -5.5,
  chassisMass: 18.0,
  bumpHeight: 0.22,
} as const;

export const vehicleSuspensionScenario: ScenarioDefinition = {
  id: "vehicle-suspension",
  revision: 1,
  title: "4-Wheel Vehicle Suspension & Washboard Track",
  summary:
    "Flagship multi-joint rover featuring 4 independent SliderJoint + SpringJoint suspension struts and motorized HingeJoint wheels traversing a washboard bump track.",
  category: "flagship",
  tags: [
    "flagship",
    "vehicle",
    "suspension",
    "slider-joint",
    "spring-joint",
    "hinge-joint",
    "motor",
  ],
  learningObjective:
    "Observe interleaved PGS solving of hard prismatic slider struts, motorized wheel hinges, unilateral tire contacts, and velocity-space suspension springs over uneven terrain.",
  requiredCapabilities: [
    "rigid-body-3d",
    "joints-slider",
    "joints-spring",
    "joints-hinge",
  ],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "springFrequencyHz",
      label: "Suspension spring frequency",
      type: "number",
      unit: "Hz",
      default: DEFAULT_PARAMS.springFrequencyHz,
      min: 1.0,
      max: 8.0,
      step: 0.2,
    },
    {
      key: "dampingRatio",
      label: "Shock damping ratio ζ",
      type: "number",
      default: DEFAULT_PARAMS.dampingRatio,
      min: 0.05,
      max: 1.2,
      step: 0.05,
    },
    {
      key: "motorSpeedRad",
      label: "Wheel drive speed",
      type: "number",
      unit: "rad/s",
      default: DEFAULT_PARAMS.motorSpeedRad,
      min: -12,
      max: 0,
      step: 0.5,
    },
    {
      key: "chassisMass",
      label: "Chassis mass",
      type: "number",
      unit: "kg",
      default: DEFAULT_PARAMS.chassisMass,
      min: 8,
      max: 45,
      step: 2,
    },
    {
      key: "bumpHeight",
      label: "Washboard bump height",
      type: "number",
      unit: "m",
      default: DEFAULT_PARAMS.bumpHeight,
      min: 0.0,
      max: 0.45,
      step: 0.02,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (Balanced Suspension)",
      description:
        "3.2 Hz springs with ζ=0.45 damping driving across uniform 0.22 m washboard speed bumps.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 300,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "underdamped",
      label: "Underdamped Bounce (ζ = 0.12)",
      description:
        "Low shock damping highlights sustained chassis pitch and heave oscillations after bump impacts.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 300,
      params: { ...DEFAULT_PARAMS, dampingRatio: 0.12, springFrequencyHz: 2.6 },
      isReference: false,
    },
    {
      id: "stiff-heavy",
      label: "Stiff Heavy Payload (36 kg)",
      description:
        "Doubles chassis mass with stiffer 5.2 Hz springs and higher shock damping.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 300,
      params: {
        ...DEFAULT_PARAMS,
        chassisMass: 36.0,
        springFrequencyHz: 5.2,
        dampingRatio: 0.65,
      },
      isReference: false,
    },
    {
      id: "uneven-bumps",
      label: "High Washboard Track (0.34 m)",
      description:
        "Tall alternating left/right bumps testing independent roll compliance across struts.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 300,
      params: { ...DEFAULT_PARAMS, bumpHeight: 0.34 },
      isReference: false,
    },
  ],

  camera: {
    id: "chase",
    label: "3/4 Chase View",
    projection: "perspective",
    position: [-2.0, 5.2, 11.5],
    target: [5.5, 1.4, 0],
    fov: 44,
  },
  cameraPresets: [
    {
      id: "chase",
      label: "3/4 Chase View",
      projection: "perspective",
      position: [-2.0, 5.2, 11.5],
      target: [5.5, 1.4, 0],
      fov: 44,
    },
    {
      id: "side-profile",
      label: "Side Track Profile",
      projection: "perspective",
      position: [6.0, 2.8, 13.0],
      target: [6.0, 1.2, 0],
      fov: 40,
    },
  ],
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: false,
    jointAnchors: true,
    sleepingState: false,
    waterPlane: false,
  },
  sourceFiles: ["site/src/scenarios/flagship/vehicle-suspension.ts"],
  docLinks: [
    { label: "Joints & Interleaved Springs", href: "docs/?doc=joints" },
    { label: "Interleaved PGS Research", href: "research/?article=interleaved-pgs-springs" },
  ],
  relatedTests: ["cpp/tests/phase_c_joints_tests.cpp"],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const freqHz = Number(params.springFrequencyHz ?? DEFAULT_PARAMS.springFrequencyHz);
    const zeta = Number(params.dampingRatio ?? DEFAULT_PARAMS.dampingRatio);
    const motorSpeed = Number(params.motorSpeedRad ?? DEFAULT_PARAMS.motorSpeedRad);
    const chassisMass = Number(params.chassisMass ?? DEFAULT_PARAMS.chassisMass);
    const bumpHeight = Number(params.bumpHeight ?? DEFAULT_PARAMS.bumpHeight);

    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setVelocityIterations(12);
    world.setPositionIterations(5);

    // Roadway slab
    world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      shape: SHAPES.BOX,
      x: 14,
      y: -0.5,
      z: 0,
      width: 60,
      height: 1.0,
      depth: 10.0,
      sFriction: 0.95,
      kFriction: 0.9,
      restitution: 0.0,
    });
    ctx.registerVisual({
      bodyId: 1,
      shape: "box",
      size: [60, 1.0, 10.0],
      colorHex: 0x334155,
    });

    // Washboard bumps (staggered pairs along X)
    let nextId = 10;
    if (bumpHeight > 0.01) {
      for (let i = 0; i < 6; i++) {
        const bx = 2.0 + i * 2.8;
        const zOff = i % 2 === 0 ? -0.9 : 0.9;
        const bw = 0.75;
        const bd = 2.6;
        const id = nextId++;
        world.createBody({
          id,
          type: BODY_TYPES.FIXED_OBJECT,
          shape: SHAPES.BOX,
          x: bx,
          y: bumpHeight * 0.5,
          z: zOff,
          width: bw,
          height: bumpHeight,
          depth: bd,
          sFriction: 0.9,
          kFriction: 0.85,
          restitution: 0.0,
        });
        ctx.registerVisual({
          bodyId: id,
          shape: "box",
          size: [bw, bumpHeight, bd],
          colorHex: 0x64748b,
        });
      }
    }

    // Chassis body (category 0x0002, collides with ground 0x0001 only so struts/wheels never self-jam)
    const chassisY = 1.65;
    const chassis = world.createBody({
      id: 100,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      shape: SHAPES.BOX,
      x: -4.0,
      y: chassisY,
      z: 0,
      width: 3.2,
      height: 0.5,
      depth: 1.6,
      mass: chassisMass,
      sFriction: 0.5,
      kFriction: 0.4,
      canSleep: false,
      categoryBits: 0x0002,
      maskBits: 0x0001,
    });
    ctx.registerVisual({
      bodyId: 100,
      shape: "box",
      size: [3.2, 0.5, 1.6],
      colorHex: 0x38bdf8,
    });

    const wheelOffsets: Array<[number, number]> = [
      [-1.15, -1.05],
      [-1.15, 1.05],
      [1.15, -1.05],
      [1.15, 1.05],
    ];
    const qWheel = quatFromAxisAngle(1, 0, 0, Math.PI / 2);
    const wheelIds: number[] = [];

    for (let i = 0; i < wheelOffsets.length; i++) {
      const [ox, oz] = wheelOffsets[i];
      const hubId = 200 + i;
      const wheelId = 300 + i;
      const wx = -4.0 + ox;
      const wy = chassisY - 0.65;
      const wz = oz;

      // Suspension upright / hub constrained along chassis local Y via SliderJoint + SpringJoint
      const hub = world.createBody({
        id: hubId,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        shape: SHAPES.BOX,
        x: wx,
        y: wy,
        z: wz,
        width: 0.28,
        height: 0.28,
        depth: 0.28,
        mass: 1.5,
        canSleep: false,
        categoryBits: 0x0002,
        maskBits: 0x0001,
      });
      ctx.registerVisual({
        bodyId: hubId,
        shape: "box",
        size: [0.28, 0.28, 0.28],
        colorHex: 0xf59e0b,
      });

      world.createSliderJoint(chassis, hub, {
        worldAnchor: { x: wx, y: wy, z: wz },
        worldAxis: { x: 0, y: 1, z: 0 },
        enableLimit: true,
        lowerTranslation: -0.35,
        upperTranslation: 0.35,
      });

      world.createSpringJoint(chassis, hub, {
        anchorA: { x: ox, y: 0.0, z: oz },
        anchorB: { x: 0, y: 0, z: 0 },
        length: 0.65,
        frequencyHz: freqHz,
        dampingRatio: zeta,
      });

      // Cylindrical tire wheel driven by motorized HingeJoint on Z axle
      const wheel = world.createBody({
        id: wheelId,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        shape: SHAPES.CYLINDER,
        x: wx,
        y: wy,
        z: wz,
        qx: qWheel[0],
        qy: qWheel[1],
        qz: qWheel[2],
        qw: qWheel[3],
        radius: 0.48,
        halfHeight: 0.18,
        mass: 2.2,
        sFriction: 1.0,
        kFriction: 0.95,
        restitution: 0.0,
        canSleep: false,
        categoryBits: 0x0004,
        maskBits: 0x0001,
      });
      ctx.registerVisual({
        bodyId: wheelId,
        shape: "cylinder",
        radius: 0.48,
        halfHeight: 0.18,
        colorHex: 0x1e293b,
      });

      world.createHingeJoint(hub, wheel, {
        worldAnchor: { x: wx, y: wy, z: wz },
        worldAxis: { x: 0, y: 0, z: 1 },
        enableMotor: true,
        motorSpeed,
        maxMotorTorque: 48,
      });

      wheelIds.push(wheelId);
    }

    ctx.setMeta("wheelIds", wheelIds);
    ctx.setMeta("startX", -4.0);
    ctx.setMeta("minChassisY", chassisY);
    ctx.setMeta("maxChassisY", chassisY);
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const chassis = ctx.world.getBodyById(100);
    if (!chassis) return {};
    const startX = ctx.getMeta<number>("startX") ?? -4.0;
    const minY = Math.min(ctx.getMeta<number>("minChassisY") ?? chassis.y, chassis.y);
    const maxY = Math.max(ctx.getMeta<number>("maxChassisY") ?? chassis.y, chassis.y);
    ctx.setMeta("minChassisY", minY);
    ctx.setMeta("maxChassisY", maxY);

    return {
      distanceTraveledM: chassis.x - startX,
      chassisY: chassis.y,
      chassisSpeedX: chassis.vx,
      chassisHeaveSpanM: maxY - minY,
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    m: Record<string, number>,
  ): InvariantResult[] {
    const invs: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 200) {
      invs.push({
        id: "rover-forward-progress",
        label: "Rover drives forward across washboard track",
        passed: (m.distanceTraveledM ?? 0) > 2.5,
        step,
        observed: m.distanceTraveledM ?? 0,
        expected: "> 2.5 m",
        unit: "m",
      });
      invs.push({
        id: "chassis-ground-clearance",
        label: "Chassis stays upright above roadway",
        passed: (m.chassisY ?? 0) > 0.65 && (m.chassisY ?? 0) < 4.5,
        step,
        observed: m.chassisY ?? 0,
        expected: "0.65..4.5 m",
        unit: "m",
      });
    }
    return invs;
  },
};
