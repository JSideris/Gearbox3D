import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import type { HingeJoint, SliderJoint } from "../../../../typescript/src/joints.js";
import type { FixtureOptions } from "../../../../typescript/src/types.js";
import { checkAllBodiesFinite, quatFromAxisAngle } from "../metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "../types.js";

const DEFAULT_PARAMS = {
  driveSpeed: 1.6,
  gearRatio: 2.0,
  gateStiffnessHz: 2.5,
  bumperFrequencyHz: 3.5,
  marbleCount: 6,
  marbleRestitution: 0.35,
} as const;

const CAT_FRAME = 0x0001;
const CAT_WHEEL = 0x0002;
const CAT_MARBLE = 0x0004;
const CAT_MECH = 0x0008;

const WHEEL_X = -3.2;
const WHEEL_Y = 3.55;
const INNER_R = 1.58;
const PADDLE_TIP_R = 2.52;
const SHROUD_R = 2.68;
const MARBLE_RADIUS = 0.28;

// Zone tracking for genuine physical recirculation progress:
// 0 = lift ascent (left side of wheel), 1 = upper chute, 2 = lower return track
function classifyMarbleZone(x: number, y: number): number {
  if (x < -1.1 && y >= 1.55) return 0; // Ascending in lift wheel
  if (x >= -1.1 && y >= 2.7) return 1; // Upper chute & gate
  return 2; // Cushion drop & lower return ramp into pickup trough
}

export const marbleMachineScenario: ScenarioDefinition = {
  id: "marble-machine",
  revision: 1,
  title: "Recirculating Marble Machine",
  summary:
    "Flagship multi-mechanism rigid-body loop: motorized scoop lift wheel, unwrapped GearJoint timing rotor, spring-returned hinged metering gate, and slider-guided spring cushion recirculating marbles with zero teleport hacks.",
  category: "flagship",
  tags: [
    "flagship",
    "machinery",
    "gears",
    "hinge",
    "spring",
    "gates",
    "contacts",
    "recirculating",
  ],
  learningObjective:
    "Inspect continuous multi-joint rigid-body power transmission (motorized HingeJoint, unwrapped GearJoint, limited HingeJoint + SpringJoint gate, SliderJoint + SpringJoint cushion) interacting with dynamic rolling marbles under interleaved PGS.",
  requiredCapabilities: [
    "rigid-body-3d",
    "joints-hinge",
    "joints-gear",
    "joints-spring",
    "joints-slider",
  ],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "driveSpeed",
      label: "Lift wheel drive speed",
      type: "number",
      unit: "rad/s",
      default: DEFAULT_PARAMS.driveSpeed,
      min: 0.5,
      max: 3.5,
      step: 0.1,
    },
    {
      key: "gearRatio",
      label: "Timing gear ratio",
      type: "number",
      default: DEFAULT_PARAMS.gearRatio,
      min: 0.5,
      max: 4.0,
      step: 0.25,
    },
    {
      key: "gateStiffnessHz",
      label: "Gate return frequency",
      type: "number",
      unit: "Hz",
      default: DEFAULT_PARAMS.gateStiffnessHz,
      min: 0.5,
      max: 6.0,
      step: 0.25,
    },
    {
      key: "bumperFrequencyHz",
      label: "Cushion spring frequency",
      type: "number",
      unit: "Hz",
      default: DEFAULT_PARAMS.bumperFrequencyHz,
      min: 1.0,
      max: 8.0,
      step: 0.25,
    },
    {
      key: "marbleCount",
      label: "Marble count",
      type: "number",
      unit: "count",
      default: DEFAULT_PARAMS.marbleCount,
      min: 2,
      max: 12,
      step: 1,
    },
    {
      key: "marbleRestitution",
      label: "Marble restitution",
      type: "number",
      default: DEFAULT_PARAMS.marbleRestitution,
      min: 0.0,
      max: 0.85,
      step: 0.05,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (6 Marbles · Steady Recirculation)",
      description:
        "Six marbles continuously cycling through the scoop wheel, upper chute, metering gate, spring cushion, and lower return ramp.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 480,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "high-throughput",
      label: "High Throughput (10 Marbles · Fast Wheel)",
      description:
        "Faster lift wheel (2.5 rad/s) and 10 marbles with 1.5:1 timing gear coupling.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 480,
      params: {
        ...DEFAULT_PARAMS,
        driveSpeed: 2.5,
        marbleCount: 10,
        gearRatio: 1.5,
      },
      isReference: false,
    },
    {
      id: "stiff-gate",
      label: "Stiff Gate & Bouncy Marbles",
      description:
        "Higher gate return stiffness (5.5 Hz) and higher marble restitution (0.60).",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 480,
      params: {
        ...DEFAULT_PARAMS,
        gateStiffnessHz: 5.5,
        marbleRestitution: 0.6,
      },
      isReference: false,
    },
  ],

  camera: {
    id: "overview",
    label: "Machine Overview",
    projection: "perspective",
    position: [0.3, 4.4, 14.8],
    target: [-0.2, 3.3, 0],
    fov: 42,
  },
  cameraPresets: [
    {
      id: "overview",
      label: "Machine Overview",
      projection: "perspective",
      position: [0.3, 4.4, 14.8],
      target: [-0.2, 3.3, 0],
      fov: 42,
    },
    {
      id: "gear-train",
      label: "Lift Wheel & Gear Train",
      projection: "perspective",
      position: [-4.6, 4.4, 8.8],
      target: [-4.4, 3.9, 0],
      fov: 42,
    },
    {
      id: "gate-and-spring",
      label: "Metering Gate & Spring Cushion",
      projection: "perspective",
      position: [2.8, 3.8, 7.6],
      target: [2.9, 3.1, 0],
      fov: 42,
    },
  ],
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: false,
    jointAnchors: true,
    sleepingState: false,
    waterPlane: false,
  },
  sourceFiles: ["site/src/scenarios/flagship/marble-machine.ts"],
  docLinks: [
    { label: "Joints & Constraints", href: "docs/?doc=joints" },
    { label: "Collisions & Contact Manifolds", href: "docs/?doc=collisions" },
    { label: "Simulation Pipeline", href: "docs/?doc=architecture-pipeline" },
  ],
  relatedTests: ["site/tests/phase6-headless.test.mjs"],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const driveSpeed = Number(params.driveSpeed ?? DEFAULT_PARAMS.driveSpeed);
    const gearRatio = Number(params.gearRatio ?? DEFAULT_PARAMS.gearRatio);
    const gateStiffnessHz = Number(
      params.gateStiffnessHz ?? DEFAULT_PARAMS.gateStiffnessHz,
    );
    const bumperFrequencyHz = Number(
      params.bumperFrequencyHz ?? DEFAULT_PARAMS.bumperFrequencyHz,
    );
    const marbleCount = Math.max(
      2,
      Math.min(12, Math.round(Number(params.marbleCount ?? DEFAULT_PARAMS.marbleCount))),
    );
    const marbleRestitution = Number(
      params.marbleRestitution ?? DEFAULT_PARAMS.marbleRestitution,
    );

    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setVelocityIterations(10);
    world.setPositionIterations(4);

    // 1. Fixed machine frame + tracks + shroud + side guard rails (id: 1)
    const frameFixtures: FixtureOptions[] = [];

    const addTrackSegment = (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      thickness: number,
      depth: number,
    ) => {
      const mx = 0.5 * (x1 + x2);
      const my = 0.5 * (y1 + y2);
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy);
      const angle = Math.atan2(dy, dx);
      const [qx, qy, qz, qw] = quatFromAxisAngle(0, 0, 1, angle);
      frameFixtures.push({
        shape: SHAPES.BOX,
        localX: mx,
        localY: my,
        localZ: 0,
        localQx: qx,
        localQy: qy,
        localQz: qz,
        localQw: qw,
        width: len,
        height: thickness,
        depth,
        sFriction: 0.25,
        kFriction: 0.18,
        restitution: 0.15,
        categoryBits: CAT_FRAME,
        maskBits: CAT_MARBLE,
      });
    };

    // Curved pickup & lift shroud around the left/bottom/top of the lift wheel
    // Spans from 282 deg (bottom-right pickup mouth) clockwise through 270 -> 180 -> 90 -> 42 deg (discharge lip)
    const shroudCount = 16;
    const startDeg = 282;
    const endDeg = 42;
    const stepDeg = (endDeg - startDeg) / shroudCount; // negative (clockwise)
    for (let i = 0; i < shroudCount; i++) {
      const a0 = ((startDeg + i * stepDeg) * Math.PI) / 180;
      const a1 = ((startDeg + (i + 1) * stepDeg) * Math.PI) / 180;
      const x1 = WHEEL_X + SHROUD_R * Math.cos(a0);
      const y1 = WHEEL_Y + SHROUD_R * Math.sin(a0);
      const x2 = WHEEL_X + SHROUD_R * Math.cos(a1);
      const y2 = WHEEL_Y + SHROUD_R * Math.sin(a1);
      addTrackSegment(x1, y1, x2, y2, 0.22, 0.92);
    }

    // Upper sloped chute: catches marbles exiting the scoop wheel on the right exterior
    // and routes them through the metering gate to the spring impact cushion
    addTrackSegment(-0.62, 4.18, 3.85, 3.22, 0.22, 0.92);

    // Right backstop wall behind the spring cushion so fast marbles always rebound onto lower track
    addTrackSegment(5.42, 1.55, 5.42, 4.45, 0.24, 0.92);

    // Lower return ramp: guides marbles from the tilted spring cushion back into the bottom pickup trough
    addTrackSegment(3.98, 1.88, -2.28, 0.98, 0.22, 0.92);

    // Small base plinth under the machine for visual grounding
    frameFixtures.push({
      shape: SHAPES.BOX,
      localX: 0.2,
      localY: 0.35,
      localZ: 0,
      width: 12.6,
      height: 0.4,
      depth: 1.5,
      sFriction: 0.6,
      kFriction: 0.5,
      restitution: 0.1,
      categoryBits: CAT_FRAME,
      maskBits: CAT_MARBLE,
    });

    const frame = world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 0,
      y: 0,
      z: 0,
      fixtures: frameFixtures,
    });
    ctx.registerVisual({ bodyId: 1, shape: "compound", colorIndex: 4 });

    // Transparent/hidden-in-showcase Z-confinement guard planes (id: 2)
    // Confines marbles strictly to |z| <= 0.42 m without blocking showcase visuals
    world.createBody({
      id: 2,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 0,
      y: 3.4,
      z: 0,
      fixtures: [
        {
          shape: SHAPES.BOX,
          localX: 0,
          localY: 0,
          localZ: 0.48,
          width: 14.0,
          height: 8.0,
          depth: 0.12,
          sFriction: 0.08,
          kFriction: 0.05,
          restitution: 0.1,
          categoryBits: CAT_FRAME,
          maskBits: CAT_MARBLE,
        },
        {
          shape: SHAPES.BOX,
          localX: 0,
          localY: 0,
          localZ: -0.48,
          width: 14.0,
          height: 8.0,
          depth: 0.12,
          sFriction: 0.08,
          kFriction: 0.05,
          restitution: 0.1,
          categoryBits: CAT_FRAME,
          maskBits: CAT_MARBLE,
        },
      ],
    });
    ctx.registerVisual({
      bodyId: 2,
      shape: "compound",
      hiddenInShowcase: true,
    });

    // Fixed anchor posts for timing gear (id: 3), metering gate (id: 4), and spring cushion (id: 5)
    const gearBase = world.createBody({
      id: 3,
      type: BODY_TYPES.FIXED_OBJECT,
      x: -6.85,
      y: 5.05,
      z: 0,
      shape: SHAPES.BOX,
      width: 0.36,
      height: 0.36,
      depth: 0.5,
      categoryBits: CAT_FRAME,
      maskBits: 0x0,
    });
    ctx.registerVisual({
      bodyId: 3,
      shape: "box",
      size: [0.36, 0.36, 0.5],
      colorIndex: 4,
    });

    const gatePost = world.createBody({
      id: 4,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 1.55,
      y: 4.82,
      z: 0,
      shape: SHAPES.BOX,
      width: 0.28,
      height: 0.28,
      depth: 0.96,
      categoryBits: CAT_FRAME,
      maskBits: 0x0,
    });
    ctx.registerVisual({
      bodyId: 4,
      shape: "box",
      size: [0.28, 0.28, 0.96],
      colorIndex: 4,
    });

    const cushionBase = world.createBody({
      id: 5,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 4.65,
      y: 0.95,
      z: 0,
      shape: SHAPES.BOX,
      width: 0.45,
      height: 0.3,
      depth: 0.92,
      categoryBits: CAT_FRAME,
      maskBits: 0x0,
    });
    ctx.registerVisual({
      bodyId: 5,
      shape: "box",
      size: [0.45, 0.3, 0.92],
      colorIndex: 4,
    });

    // 2. Motorized Scoop Lift Wheel (id: 10)
    // Compound hexagonal inner drum + 6 forward-swept scoop paddles so marbles
    // cradle securely while ascending on the left and roll out cleanly on the right
    const wheelFixtures: FixtureOptions[] = [];
    const numBlades = 6;
    const drumSide = 2 * INNER_R * Math.tan(Math.PI / numBlades) * 1.04;
    for (let i = 0; i < numBlades; i++) {
      const a = (i * 2 * Math.PI) / numBlades;
      const [dqx, dqy, dqz, dqw] = quatFromAxisAngle(0, 0, 1, a + Math.PI / 2);
      wheelFixtures.push({
        shape: SHAPES.BOX,
        localX: (INNER_R - 0.1) * Math.cos(a),
        localY: (INNER_R - 0.1) * Math.sin(a),
        localZ: 0,
        localQx: dqx,
        localQy: dqy,
        localQz: dqz,
        localQw: dqw,
        width: drumSide,
        height: 0.2,
        depth: 0.78,
        density: 1.5,
        sFriction: 0.2,
        kFriction: 0.15,
        restitution: 0.1,
        categoryBits: CAT_WHEEL,
        maskBits: CAT_MARBLE,
      });

      // Forward-swept scoop paddle extending from inner drum to outer tip
      const rootA = a;
      const tipA = a - (26 * Math.PI) / 180; // clockwise ahead
      const rx = (INNER_R - 0.05) * Math.cos(rootA);
      const ry = (INNER_R - 0.05) * Math.sin(rootA);
      const tx = PADDLE_TIP_R * Math.cos(tipA);
      const ty = PADDLE_TIP_R * Math.sin(tipA);
      const px = 0.5 * (rx + tx);
      const py = 0.5 * (ry + ty);
      const pLen = Math.hypot(tx - rx, ty - ry);
      const pAngle = Math.atan2(ty - ry, tx - rx);
      const [pqx, pqy, pqz, pqw] = quatFromAxisAngle(0, 0, 1, pAngle);
      wheelFixtures.push({
        shape: SHAPES.BOX,
        localX: px,
        localY: py,
        localZ: 0,
        localQx: pqx,
        localQy: pqy,
        localQz: pqz,
        localQw: pqw,
        width: pLen,
        height: 0.16,
        depth: 0.78,
        density: 1.5,
        sFriction: 0.2,
        kFriction: 0.15,
        restitution: 0.1,
        categoryBits: CAT_WHEEL,
        maskBits: CAT_MARBLE,
      });
    }
    // Central hub block
    wheelFixtures.push({
      shape: SHAPES.BOX,
      localX: 0,
      localY: 0,
      localZ: 0,
      width: 0.85,
      height: 0.85,
      depth: 0.86,
      density: 2.0,
      categoryBits: CAT_WHEEL,
      maskBits: 0x0,
    });

    const liftWheel = world.createBody({
      id: 10,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: WHEEL_X,
      y: WHEEL_Y,
      z: 0,
      fixtures: wheelFixtures,
      canSleep: false,
    });
    ctx.registerVisual({ bodyId: 10, shape: "compound", colorIndex: 0 });

    // Coupled timing gear rotor (id: 11)
    const [g45x, g45y, g45z, g45w] = quatFromAxisAngle(0, 0, 1, Math.PI / 4);
    const timingGear = world.createBody({
      id: 11,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: -6.85,
      y: 5.05,
      z: 0,
      fixtures: [
        {
          shape: SHAPES.BOX,
          localX: 0,
          localY: 0,
          localZ: 0,
          width: 1.85,
          height: 0.24,
          depth: 0.28,
          density: 1.2,
          categoryBits: CAT_WHEEL,
          maskBits: 0x0,
        },
        {
          shape: SHAPES.BOX,
          localX: 0,
          localY: 0,
          localZ: 0,
          localQx: g45x,
          localQy: g45y,
          localQz: g45z,
          localQw: g45w,
          width: 1.85,
          height: 0.24,
          depth: 0.28,
          density: 1.2,
          categoryBits: CAT_WHEEL,
          maskBits: 0x0,
        },
      ],
      canSleep: false,
    });
    ctx.registerVisual({ bodyId: 11, shape: "compound", colorIndex: 2 });

    // Motorized HingeJoint (id: 100) driving lift wheel clockwise (-driveSpeed around +Z)
    const liftHinge = world.createHingeJoint(frame, liftWheel, {
      id: 100,
      anchorA: { x: WHEEL_X, y: WHEEL_Y, z: 0 },
      anchorB: { x: 0, y: 0, z: 0 },
      axisA: { x: 0, y: 0, z: 1 },
      axisB: { x: 0, y: 0, z: 1 },
      enableMotor: true,
      motorSpeed: -driveSpeed,
      maxMotorTorque: 450,
    });

    // Secondary HingeJoint (id: 101) for timing gear
    const gearHinge = world.createHingeJoint(gearBase, timingGear, {
      id: 101,
      anchorA: { x: 0, y: 0, z: 0 },
      anchorB: { x: 0, y: 0, z: 0 },
      axisA: { x: 0, y: 0, z: 1 },
      axisB: { x: 0, y: 0, z: 1 },
    });

    // Unwrapped multi-turn GearJoint (id: 102)
    world.createGearJoint(liftHinge, gearHinge, {
      id: 102,
      ratio: gearRatio,
    });

    // 3. Spring-Loaded Hinged Metering Gate (id: 20)
    // Pivot at (1.55, 4.82), paddle hangs down to y = 3.92 across upper chute
    const gatePaddle = world.createBody({
      id: 20,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: 1.55,
      y: 4.37,
      z: 0,
      shape: SHAPES.BOX,
      width: 0.14,
      height: 0.9,
      depth: 0.78,
      density: 0.85,
      sFriction: 0.15,
      kFriction: 0.1,
      restitution: 0.2,
      categoryBits: CAT_MECH,
      maskBits: CAT_MARBLE,
      canSleep: false,
    });
    ctx.registerVisual({
      bodyId: 20,
      shape: "box",
      size: [0.14, 0.9, 0.78],
      colorIndex: 1,
    });

    const gateHinge = world.createHingeJoint(gatePost, gatePaddle, {
      id: 103,
      anchorA: { x: 0, y: 0, z: 0 },
      anchorB: { x: 0, y: 0.45, z: 0 },
      axisA: { x: 0, y: 0, z: 1 },
      axisB: { x: 0, y: 0, z: 1 },
      enableLimit: true,
      lowerAngle: -0.25,
      upperAngle: 1.4,
    });

    // Return SpringJoint (id: 104) pulling gate tip toward rest vertical alignment
    world.createSpringJoint(frame, gatePaddle, {
      id: 104,
      anchorA: { x: 0.65, y: 4.25, z: 0 },
      anchorB: { x: 0, y: -0.12, z: 0 },
      length: 0.9,
      frequencyHz: gateStiffnessHz,
      dampingRatio: 0.55,
    });

    // 4. Spring-Suspended Impact Cushion (id: 30)
    // Compound body with identity rotation + sloped landing deck fixture (+16 deg CCW -> slopes down-left)
    const cushionRestY = 2.25;
    const [cqx, cqy, cqz, cqw] = quatFromAxisAngle(0, 0, 1, 0.28);
    const cushion = world.createBody({
      id: 30,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: 4.65,
      y: cushionRestY,
      z: 0,
      fixtures: [
        {
          shape: SHAPES.BOX,
          localX: 0,
          localY: 0,
          localZ: 0,
          localQx: cqx,
          localQy: cqy,
          localQz: cqz,
          localQw: cqw,
          width: 1.52,
          height: 0.24,
          depth: 0.82,
          density: 2.2,
          sFriction: 0.2,
          kFriction: 0.15,
          restitution: 0.25,
          categoryBits: CAT_MECH,
          maskBits: CAT_MARBLE,
        },
      ],
      canSleep: false,
    });
    ctx.registerVisual({ bodyId: 30, shape: "compound", colorIndex: 3 });

    // Vertical SliderJoint (id: 106) guiding cushion along Y around rest height
    const cushionSlider = world.createSliderJoint(cushionBase, cushion, {
      id: 106,
      anchorA: { x: 0, y: cushionRestY - 0.95, z: 0 },
      anchorB: { x: 0, y: 0, z: 0 },
      axisA: { x: 0, y: 1, z: 0 },
      enableLimit: true,
      lowerTranslation: -0.75,
      upperTranslation: 0.35,
    });

    // Supporting SpringJoint (id: 105) under cushion
    world.createSpringJoint(cushionBase, cushion, {
      id: 105,
      anchorA: { x: 0, y: 0, z: 0 },
      anchorB: { x: 0, y: 0, z: 0 },
      length: cushionRestY - 0.95,
      frequencyHz: bumperFrequencyHz,
      dampingRatio: 0.45,
    });

    // 5. Dynamic Marbles (ids: 50 .. 50 + marbleCount - 1)
    // Seed deterministically across upper chute, cushion approach, lower return, and pickup trough
    const seedSlots: Array<[number, number, number, number]> = [
      [0.35, 4.42, 0.8, 0], // upper chute approaching metering gate
      [2.55, 3.92, 1.1, 0], // upper chute past gate approaching cushion
      [3.15, 2.28, -0.8, 0], // lower return ramp
      [1.15, 1.92, -0.9, 0], // lower return ramp mid
      [-0.85, 1.58, -0.9, 0], // lower return ramp entering trough
      [-2.65, 1.38, -0.4, 0], // bottom pickup trough
      [-0.25, 4.58, 0.7, 0], // upper chute entrance
      [1.95, 4.05, 0.9, 0], // upper chute mid-right
      [2.15, 2.12, -0.8, 0], // lower return
      [0.15, 1.76, -0.9, 0], // lower return
      [-1.75, 1.44, -0.8, 0], // pickup approach
      [3.35, 3.74, 1.2, 0], // upper chute exit
    ];

    const marbleIds: number[] = [];
    const marbleZones = new Map<number, number>();
    for (let i = 0; i < marbleCount; i++) {
      const slot = seedSlots[i % seedSlots.length];
      const layer = Math.floor(i / seedSlots.length);
      const jitterX = (ctx.rng.next() - 0.5) * 0.08;
      const jitterZ = (ctx.rng.next() - 0.5) * 0.08;
      const mx = slot[0] + jitterX;
      const my = slot[1] + layer * 0.65;
      const id = 50 + i;

      world.createBody({
        id,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        x: mx,
        y: my,
        z: jitterZ,
        vx: slot[2],
        vy: slot[3],
        vz: 0,
        shape: SHAPES.SPHERE,
        radius: MARBLE_RADIUS,
        density: 2.5,
        sFriction: 0.35,
        kFriction: 0.25,
        restitution: marbleRestitution,
        categoryBits: CAT_MARBLE,
        maskBits: CAT_FRAME | CAT_WHEEL | CAT_MARBLE | CAT_MECH,
        canSleep: false,
      });
      ctx.registerVisual({
        bodyId: id,
        shape: "sphere",
        radius: MARBLE_RADIUS,
        colorIndex: i % 4,
        instanceGroup: "marbles",
      });
      marbleIds.push(id);
      marbleZones.set(id, classifyMarbleZone(mx, my));
    }

    const c0 = liftHinge.getJointAngle() + gearRatio * gearHinge.getJointAngle();
    ctx.setMeta("liftHinge", liftHinge);
    ctx.setMeta("gearHinge", gearHinge);
    ctx.setMeta("gateHinge", gateHinge);
    ctx.setMeta("cushionSlider", cushionSlider);
    ctx.setMeta("gearRatio", gearRatio);
    ctx.setMeta("c0", c0);
    ctx.setMeta("cushionRestY", cushionRestY);
    ctx.setMeta("marbleIds", marbleIds);
    ctx.setMeta("marbleZones", marbleZones);
    ctx.setMeta("maxGearCouplingErrorRad", 0);
    ctx.setMeta("maxGateDeflectionDeg", 0);
    ctx.setMeta("maxBumperCompressionM", 0);
    ctx.setMeta("recirculationTransitions", 0);
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const { world } = ctx;
    const liftHinge = ctx.getMeta<HingeJoint>("liftHinge");
    const gearHinge = ctx.getMeta<HingeJoint>("gearHinge");
    const gateHinge = ctx.getMeta<HingeJoint>("gateHinge");
    const gearRatio = ctx.getMeta<number>("gearRatio") ?? DEFAULT_PARAMS.gearRatio;
    const c0 = ctx.getMeta<number>("c0") ?? 0;
    const cushionRestY = ctx.getMeta<number>("cushionRestY") ?? 2.25;
    const marbleIds = ctx.getMeta<number[]>("marbleIds") ?? [];
    const marbleZones = ctx.getMeta<Map<number, number>>("marbleZones");

    const liftWheelAngleRad = liftHinge ? liftHinge.getJointAngle() : 0;
    const coupledGearAngleRad = gearHinge ? gearHinge.getJointAngle() : 0;
    const gearCouplingErrorRad = Math.abs(
      liftWheelAngleRad + gearRatio * coupledGearAngleRad - c0,
    );
    const maxGearCouplingErrorRad = Math.max(
      ctx.getMeta<number>("maxGearCouplingErrorRad") ?? 0,
      gearCouplingErrorRad,
    );
    ctx.setMeta("maxGearCouplingErrorRad", maxGearCouplingErrorRad);

    const gateAngleDeg = gateHinge
      ? (gateHinge.getJointAngle() * 180) / Math.PI
      : 0;
    const maxGateDeflectionDeg = Math.max(
      ctx.getMeta<number>("maxGateDeflectionDeg") ?? 0,
      Math.abs(gateAngleDeg),
    );
    ctx.setMeta("maxGateDeflectionDeg", maxGateDeflectionDeg);

    const cushionBody = world.getBodyById(30);
    const bumperCompressionM = cushionBody
      ? Math.max(0, cushionRestY - cushionBody.y)
      : 0;
    const maxBumperCompressionM = Math.max(
      ctx.getMeta<number>("maxBumperCompressionM") ?? 0,
      bumperCompressionM,
    );
    ctx.setMeta("maxBumperCompressionM", maxBumperCompressionM);

    let containedMarbleCount = 0;
    let speedSum = 0;
    let transitions = ctx.getMeta<number>("recirculationTransitions") ?? 0;

    for (const id of marbleIds) {
      const m = world.getBodyById(id);
      if (!m) continue;
      const inBounds =
        m.x >= -6.6 &&
        m.x <= 6.2 &&
        m.y >= 0.4 &&
        m.y <= 7.2 &&
        Math.abs(m.z) <= 0.65;
      if (inBounds) containedMarbleCount++;
      speedSum += Math.hypot(m.vx, m.vy, m.vz);

      if (marbleZones) {
        const prevZone = marbleZones.get(id) ?? 0;
        const nextZone = classifyMarbleZone(m.x, m.y);
        if (nextZone !== prevZone) {
          // Count forward cycle transitions: 0->1, 1->2, 2->0
          if ((prevZone + 1) % 3 === nextZone) {
            transitions++;
          }
          marbleZones.set(id, nextZone);
        }
      }
    }
    ctx.setMeta("recirculationTransitions", transitions);

    const meanMarbleSpeedMps =
      marbleIds.length > 0 ? speedSum / marbleIds.length : 0;

    return {
      liftWheelAngleRad,
      coupledGearAngleRad,
      gearCouplingErrorRad,
      maxGearCouplingErrorRad,
      gateAngleDeg,
      maxGateDeflectionDeg,
      bumperCompressionM,
      maxBumperCompressionM,
      containedMarbleCount,
      recirculationTransitions: transitions,
      meanMarbleSpeedMps,
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
  ): InvariantResult[] {
    const results: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];

    if (step === 480) {
      const marbleCount = (ctx.getMeta<number[]>("marbleIds") ?? []).length;
      const maxGearErr = measurements.maxGearCouplingErrorRad ?? 99;
      const absWheelAngle = Math.abs(measurements.liftWheelAngleRad ?? 0);
      const contained = measurements.containedMarbleCount ?? 0;
      const maxGateDeg = measurements.maxGateDeflectionDeg ?? 0;
      const maxComp = measurements.maxBumperCompressionM ?? 0;
      const transitions = measurements.recirculationTransitions ?? 0;

      results.push({
        id: "gear-coupling",
        label: "Max unwrapped gear coupling drift < 0.20 rad",
        passed: maxGearErr < 0.2,
        step,
        observed: maxGearErr,
        expected: "< 0.20 rad",
        unit: "rad",
        bodyId: maxGearErr >= 0.2 ? 11 : undefined,
      });

      results.push({
        id: "lift-wheel-rotation",
        label: "Lift wheel completes continuous rotation (> 4.0 rad)",
        passed: absWheelAngle > 4.0,
        step,
        observed: absWheelAngle,
        expected: "> 4.0 rad",
        unit: "rad",
        bodyId: absWheelAngle <= 4.0 ? 10 : undefined,
      });

      results.push({
        id: "marbles-contained",
        label: "All marbles stay contained within the track envelope",
        passed: contained === marbleCount,
        step,
        observed: contained,
        expected: `= ${marbleCount}`,
      });

      results.push({
        id: "mechanism-actuation",
        label: "Gate deflects (> 2 deg) and spring cushion compresses (> 0.01 m)",
        passed: maxGateDeg > 2.0 && maxComp > 0.01,
        step,
        observed: Math.min(maxGateDeg, maxComp * 200),
        expected: "gate > 2.0 deg & cushion > 0.01 m",
        message: `gate=${maxGateDeg.toFixed(2)} deg, cushion=${maxComp.toFixed(4)} m`,
      });

      results.push({
        id: "recirculation-progress",
        label: "Marbles advance across recirculation zones (>= 2 transitions)",
        passed: transitions >= 2,
        step,
        observed: transitions,
        expected: ">= 2",
      });
    }

    return results;
  },
};
