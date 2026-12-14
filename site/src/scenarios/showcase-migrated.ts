import { BODY_TYPES, SHAPES } from "../../../typescript/src/constants.js";
import type { HingeJoint, SliderJoint } from "../../../typescript/src/joints.js";
import {
  checkAllBodiesFinite,
  createOctahedronVertices,
  quatFromAxisAngle,
} from "./metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "./types.js";

const JOINTS_DEFAULTS = {
  motorSpeed: 2.2,
  gearRatio: 2.0,
  springFreqHz: 2.2,
} as const;

export const jointsShowcaseScenario: ScenarioDefinition = {
  id: "joints-showcase",
  revision: 1,
  title: "Joints & Mechanisms",
  summary:
    "Four mechanisms running simultaneously: a DistanceJoint pendulum, a motorized HingeJoint coupled to a second rotor via GearJoint, a limited SliderJoint, and a damped SpringJoint.",
  category: "machinery",
  tags: ["joints", "hinge", "gear", "slider", "spring", "distance", "showcase"],
  learningObjective:
    "Inspect live joint angles, gear ratio coupling, prismatic limits, and reaction forces across Gearbox3D's bilateral joint types.",
  requiredCapabilities: [
    "rigid-body-3d",
    "joints-distance",
    "joints-hinge",
    "joints-gear",
    "joints-slider",
    "joints-spring",
  ],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "motorSpeed",
      label: "Hinge motor speed",
      type: "number",
      unit: "rad/s",
      default: JOINTS_DEFAULTS.motorSpeed,
      min: -6,
      max: 6,
      step: 0.2,
    },
    {
      key: "gearRatio",
      label: "Gear ratio",
      type: "number",
      default: JOINTS_DEFAULTS.gearRatio,
      min: 0.5,
      max: 4.0,
      step: 0.25,
    },
    {
      key: "springFreqHz",
      label: "Spring frequency",
      type: "number",
      unit: "Hz",
      default: JOINTS_DEFAULTS.springFreqHz,
      min: 0.5,
      max: 6.0,
      step: 0.2,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (All 4 Mechanisms)",
      description:
        "Exact migration of the Joints scene from examples/showcase.html.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 240,
      params: { ...JOINTS_DEFAULTS },
      isReference: true,
    },
  ],

  camera: {
    id: "front-bench",
    label: "Mechanisms Front",
    projection: "perspective",
    position: [0, 6.5, 16.5],
    target: [0, 4.2, 0],
    fov: 46,
  },
  cameraPresets: [
    {
      id: "front-bench",
      label: "Mechanisms Front",
      projection: "perspective",
      position: [0, 6.5, 16.5],
      target: [0, 4.2, 0],
      fov: 46,
    },
    {
      id: "gears-close",
      label: "Gears Close-Up",
      projection: "perspective",
      position: [0.3, 4.8, 7.2],
      target: [0.3, 4.5, 0],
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
  sourceFiles: ["site/src/scenarios/showcase-migrated.ts"],
  docLinks: [{ label: "Joints & Constraints", href: "docs/?doc=joints" }],
  relatedTests: ["site/tests/phase2-headless.test.mjs"],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const motorSpeed = Number(params.motorSpeed ?? 2.2);
    const gearRatio = Number(params.gearRatio ?? 2.0);
    const springFreqHz = Number(params.springFreqHz ?? 2.2);

    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    // Floor plane (id: 1)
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
    ctx.registerVisual({ bodyId: 1, shape: "plane", hiddenInShowcase: true });

    // 1. Pendulum (DistanceJoint)
    const pAnchor = world.createBody({
      id: 10,
      type: BODY_TYPES.FIXED_OBJECT,
      x: -5.5,
      y: 7.0,
      z: 0,
      shape: SHAPES.SPHERE,
      radius: 0.22,
      isSensor: true,
    });
    ctx.registerVisual({
      bodyId: 10,
      shape: "sphere",
      radius: 0.22,
      colorIndex: 1,
    });
    const pBob = world.createBody({
      id: 11,
      x: -3.2,
      y: 7.0,
      z: 0,
      shape: SHAPES.SPHERE,
      radius: 0.45,
      density: 1.2,
      canSleep: false,
    });
    ctx.registerVisual({
      bodyId: 11,
      shape: "sphere",
      radius: 0.45,
      colorIndex: 0,
    });
    world.createDistanceJoint(pAnchor, pBob, { id: 1, length: 2.3 });

    // 2. Motorized Hinge + coupled GearJoint
    const gAnchor1 = world.createBody({
      id: 20,
      type: BODY_TYPES.FIXED_OBJECT,
      x: -1.0,
      y: 4.5,
      z: 0,
      shape: SHAPES.SPHERE,
      radius: 0.2,
      isSensor: true,
    });
    ctx.registerVisual({
      bodyId: 20,
      shape: "sphere",
      radius: 0.2,
      colorIndex: 1,
    });
    const gRotor1 = world.createBody({
      id: 21,
      x: -1.0,
      y: 4.5,
      z: 0,
      shape: SHAPES.BOX,
      width: 2.0,
      height: 0.3,
      depth: 0.3,
      density: 1.0,
      canSleep: false,
    });
    ctx.registerVisual({
      bodyId: 21,
      shape: "box",
      size: [2.0, 0.3, 0.3],
      colorIndex: 0,
    });
    const hinge1 = world.createHingeJoint(gAnchor1, gRotor1, {
      id: 2,
      worldAnchor: { x: -1.0, y: 4.5, z: 0 },
      worldAxis: { x: 0, y: 0, z: 1 },
      enableMotor: true,
      motorSpeed,
      maxMotorTorque: 40.0,
    });

    const gAnchor2 = world.createBody({
      id: 22,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 1.6,
      y: 4.5,
      z: 0,
      shape: SHAPES.SPHERE,
      radius: 0.2,
      isSensor: true,
    });
    ctx.registerVisual({
      bodyId: 22,
      shape: "sphere",
      radius: 0.2,
      colorIndex: 1,
    });
    const gRotor2 = world.createBody({
      id: 23,
      x: 1.6,
      y: 4.5,
      z: 0,
      shape: SHAPES.BOX,
      width: 1.5,
      height: 0.3,
      depth: 0.3,
      density: 1.0,
      canSleep: false,
    });
    ctx.registerVisual({
      bodyId: 23,
      shape: "box",
      size: [1.5, 0.3, 0.3],
      colorIndex: 2,
    });
    const hinge2 = world.createHingeJoint(gAnchor2, gRotor2, {
      id: 3,
      worldAnchor: { x: 1.6, y: 4.5, z: 0 },
      worldAxis: { x: 0, y: 0, z: 1 },
    });
    world.createGearJoint(hinge1, hinge2, { id: 4, ratio: gearRatio });

    // 3. SliderJoint with limits
    const sRail = world.createBody({
      id: 30,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 5.0,
      y: 6.0,
      z: 0,
      shape: SHAPES.BOX,
      width: 0.3,
      height: 0.3,
      depth: 0.3,
      isSensor: true,
    });
    ctx.registerVisual({
      bodyId: 30,
      shape: "box",
      size: [0.3, 0.3, 0.3],
      colorIndex: 1,
    });
    const sCar = world.createBody({
      id: 31,
      x: 5.0,
      y: 6.0,
      z: 0,
      vx: 3.5,
      shape: SHAPES.BOX,
      width: 0.9,
      height: 0.6,
      depth: 0.6,
      density: 1.0,
      canSleep: false,
    });
    ctx.registerVisual({
      bodyId: 31,
      shape: "box",
      size: [0.9, 0.6, 0.6],
      colorIndex: 0,
    });
    world.createSliderJoint(sRail, sCar, {
      id: 5,
      worldAnchor: { x: 5.0, y: 6.0, z: 0 },
      worldAxis: { x: 1, y: 0, z: 0 },
      enableLimit: true,
      lowerTranslation: -1.6,
      upperTranslation: 1.6,
    });

    // 4. SpringJoint
    const spAnchor = world.createBody({
      id: 40,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 5.0,
      y: 3.5,
      z: 2.5,
      shape: SHAPES.SPHERE,
      radius: 0.2,
      isSensor: true,
    });
    ctx.registerVisual({
      bodyId: 40,
      shape: "sphere",
      radius: 0.2,
      colorIndex: 1,
    });
    const spMass = world.createBody({
      id: 41,
      x: 5.0,
      y: 1.4,
      z: 2.5,
      shape: SHAPES.BOX,
      width: 0.7,
      height: 0.7,
      depth: 0.7,
      density: 1.0,
      canSleep: false,
    });
    ctx.registerVisual({
      bodyId: 41,
      shape: "box",
      size: [0.7, 0.7, 0.7],
      colorIndex: 2,
    });
    world.createSpringJoint(spAnchor, spMass, {
      id: 6,
      length: 1.4,
      frequencyHz: springFreqHz,
      dampingRatio: 0.25,
    });

    ctx.setMeta("gearRatio", gearRatio);
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const { world } = ctx;
    const gearRatio = ctx.getMeta<number>("gearRatio") ?? 2.0;
    const hinge1 = world.getJointById(2) as HingeJoint | undefined;
    const hinge2 = world.getJointById(3) as HingeJoint | undefined;
    const slider = world.getJointById(5) as SliderJoint | undefined;
    const spAnchor = world.getBodyById(40);
    const spMass = world.getBodyById(41);

    const hinge1AngleRad = hinge1 ? hinge1.getJointAngle() : 0;
    const hinge2AngleRad = hinge2 ? hinge2.getJointAngle() : 0;
    const gearErrorRad = Math.abs(hinge1AngleRad + gearRatio * hinge2AngleRad);
    const sliderTranslationM = slider ? slider.getJointTranslation() : 0;
    const springLengthM =
      spAnchor && spMass
        ? Math.hypot(
            spMass.x - spAnchor.x,
            spMass.y - spAnchor.y,
            spMass.z - spAnchor.z,
          )
        : 0;

    return {
      hinge1AngleRad,
      hinge2AngleRad,
      gearErrorRad,
      sliderTranslationM,
      springLengthM,
      bodyCount: world.getBodyCount(),
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
  ): InvariantResult[] {
    const results: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];
    if (step === 240) {
      const gearErr = measurements.gearErrorRad ?? 0;
      const sliderT = measurements.sliderTranslationM ?? 0;

      results.push({
        id: "gear-coupling",
        label: "Gear coupling error (|θ1 + r·θ2|)",
        passed: gearErr < 0.35,
        step,
        observed: gearErr,
        expected: "< 0.35 rad",
        unit: "rad",
      });

      results.push({
        id: "slider-limits",
        label: "Slider translation within limits [-1.75, 1.75] m",
        passed: sliderT >= -1.75 && sliderT <= 1.75,
        step,
        observed: sliderT,
        expected: "-1.75 .. 1.75 m",
        unit: "m",
      });
    }
    return results;
  },
};

const TERRAIN_DEFAULTS = {
  restitution: 0.25,
  sFriction: 0.65,
} as const;

export const terrainAndShapesScenario: ScenarioDefinition = {
  id: "terrain-and-shapes",
  revision: 1,
  title: "Terrain & Compound Shapes",
  summary:
    "11×11 wavy heightfield dish, concave TriangleMesh V-trough, capsule, tilted cylinder, and three indexless ConvexHull octahedra settling without falling through.",
  category: "terrain",
  tags: [
    "heightfield",
    "triangle-mesh",
    "convex-hull",
    "capsule",
    "cylinder",
    "showcase",
  ],
  learningObjective:
    "Exercise pooled Heightfield, TriangleMesh, and indexless ConvexHull shapes in ShapePool alongside Capsule and Cylinder collision detection.",
  requiredCapabilities: [
    "rigid-body-3d",
    "shape-heightfield",
    "shape-triangle-mesh",
    "shape-convex-hull",
  ],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "restitution",
      label: "Restitution",
      type: "number",
      default: TERRAIN_DEFAULTS.restitution,
      min: 0,
      max: 0.9,
      step: 0.05,
    },
    {
      key: "sFriction",
      label: "Static friction",
      type: "number",
      default: TERRAIN_DEFAULTS.sFriction,
      min: 0,
      max: 1.5,
      step: 0.05,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (Dish + Trough + Shapes)",
      description:
        "Exact migration of the Terrain & Shapes scene from examples/showcase.html.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 240,
      params: { ...TERRAIN_DEFAULTS },
      isReference: true,
    },
  ],

  camera: {
    id: "terrain-quarter",
    label: "Terrain 3/4",
    projection: "perspective",
    position: [10, 9, 14],
    target: [0, 2.0, 0],
    fov: 46,
  },
  cameraPresets: [
    {
      id: "terrain-quarter",
      label: "Terrain 3/4",
      projection: "perspective",
      position: [10, 9, 14],
      target: [0, 2.0, 0],
      fov: 46,
    },
    {
      id: "trough-close",
      label: "V-Trough Close-Up",
      projection: "perspective",
      position: [-6.5, 6.5, 6.5],
      target: [-2.5, 3.5, 0],
      fov: 45,
    },
  ],
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: false,
    jointAnchors: false,
    sleepingState: true,
    waterPlane: false,
  },
  sourceFiles: ["site/src/scenarios/showcase-migrated.ts"],
  docLinks: [{ label: "Pooled 3D Shapes & ShapePool", href: "docs/?doc=shapes" }],
  relatedTests: ["site/tests/phase2-headless.test.mjs"],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const restitution = Number(params.restitution ?? 0.25);
    const sFriction = Number(params.sFriction ?? 0.65);

    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    // 11x11 wavy heightfield dish
    const rows = 11;
    const cols = 11;
    const cellSize = 1.6;
    const heights: number[] = [];
    const halfR = (rows - 1) * 0.5;
    const halfC = (cols - 1) * 0.5;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = (c - halfC) * cellSize;
        const z = (r - halfR) * cellSize;
        const bowl = 0.035 * (x * x + z * z);
        const wave = 0.35 * Math.sin(x * 0.45) * Math.cos(z * 0.45);
        heights.push(bowl + wave);
      }
    }
    const hfHandle = world.createHeightfieldShape(
      rows,
      cols,
      cellSize,
      cellSize,
      heights,
    );
    world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 0,
      y: 0,
      z: 0,
      shape: SHAPES.HEIGHTFIELD,
      shapeHandle: hfHandle,
      sFriction,
      kFriction: Math.max(0, sFriction - 0.15),
      restitution: 0.2,
    });
    ctx.registerVisual({
      bodyId: 1,
      shape: "heightfield",
      colorHex: 0xc8ced8,
    });

    // Concave TriangleMesh V-trough perched above left side
    const troughVerts = [
      -4.5, 4.2, -1.5, -4.5, 4.2, 1.5, -2.5, 3.0, -1.5, -2.5, 3.0, 1.5, -0.8,
      3.9, -1.5, -0.8, 3.9, 1.5,
    ];
    const troughIdx = [0, 1, 2, 2, 1, 3, 2, 3, 4, 4, 3, 5];
    const meshHandle = world.createTriangleMeshShape(troughVerts, troughIdx);
    world.createBody({
      id: 2,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 0,
      y: 0,
      z: 0,
      shape: SHAPES.TRIANGLE_MESH,
      shapeHandle: meshHandle,
      sFriction: 0.5,
      kFriction: 0.4,
    });
    ctx.registerVisual({
      bodyId: 2,
      shape: "mesh",
      colorHex: 0x4b5563,
    });

    // Capsule (id: 10)
    world.createBody({
      id: 10,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: -2.8,
      y: 6.0,
      z: 0,
      shape: SHAPES.CAPSULE,
      radius: 0.4,
      halfHeight: 0.6,
      density: 1.0,
      restitution,
    });
    ctx.registerVisual({
      bodyId: 10,
      shape: "capsule",
      radius: 0.4,
      halfHeight: 0.6,
      colorIndex: 0,
    });

    // Tilted Cylinder (id: 11)
    const [cqx, cqy, cqz, cqw] = quatFromAxisAngle(0, 0, 1, 0.5);
    world.createBody({
      id: 11,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: 2.2,
      y: 6.5,
      z: -1.0,
      qx: cqx,
      qy: cqy,
      qz: cqz,
      qw: cqw,
      shape: SHAPES.CYLINDER,
      radius: 0.5,
      halfHeight: 0.7,
      density: 1.0,
      restitution,
    });
    ctx.registerVisual({
      bodyId: 11,
      shape: "cylinder",
      radius: 0.5,
      halfHeight: 0.7,
      colorIndex: 1,
    });

    // Three indexless ConvexHull octahedra (ids: 20..22)
    for (let i = 0; i < 3; i++) {
      const hullH = world.createConvexHullShape(createOctahedronVertices(0.65));
      const [rqx, rqy, rqz, rqw] = quatFromAxisAngle(
        1,
        0.5,
        0.2,
        0.4 + i * 0.7,
      );
      const id = 20 + i;
      world.createBody({
        id,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        x: -1.0 + i * 2.1,
        y: 7.5 + i * 1.2,
        z: 1.4 - i * 0.8,
        qx: rqx,
        qy: rqy,
        qz: rqz,
        qw: rqw,
        shape: SHAPES.CONVEX_HULL,
        shapeHandle: hullH,
        density: 1.0,
        restitution,
      });
      ctx.registerVisual({
        bodyId: id,
        shape: "hull",
        colorIndex: i % 3,
      });
    }
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const { world } = ctx;
    let minDynamicY = Infinity;
    let maxBodySpeedMps = 0;
    let sleepingCount = 0;

    world.iterateBodies((b) => {
      if (b.type === BODY_TYPES.DYNAMIC_OBJECT) {
        if (b.y < minDynamicY) minDynamicY = b.y;
        const speed = Math.hypot(b.vx, b.vy, b.vz);
        if (speed > maxBodySpeedMps) maxBodySpeedMps = speed;
      }
      if (b.isSleeping) sleepingCount++;
    });

    return {
      minDynamicY: Number.isFinite(minDynamicY) ? minDynamicY : 0,
      maxBodySpeedMps,
      bodyCount: world.getBodyCount(),
      sleepingCount,
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
  ): InvariantResult[] {
    const results: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];
    if (step === 240) {
      const minY = measurements.minDynamicY ?? 0;
      results.push({
        id: "terrain-containment",
        label: "No dynamic body falls through terrain (minY > -1.0 m)",
        passed: minY > -1.0,
        step,
        observed: minY,
        expected: "> -1.0 m",
        unit: "m",
      });
    }
    return results;
  },
};
