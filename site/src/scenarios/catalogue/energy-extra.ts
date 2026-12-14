import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import {
  checkAllBodiesFinite,
  computeMechanicalEnergy,
  quatFromAxisAngle,
} from "../metrics.js";
import type { ScenarioDefinition } from "../types.js";

const SOURCE = "site/src/scenarios/catalogue/energy-extra.ts";

export const newtonsCradleFiveBallScenario: ScenarioDefinition = {
  id: "newtons-cradle-five-ball",
  revision: 1,
  title: "Newton's Cradle (5-Ball Elastic Chain)",
  summary:
    "Five identical elastic spheres suspended on DistanceJoint cords demonstrating momentum and kinetic energy transmission under 3D KRB.",
  category: "energy",
  tags: ["energy", "krb", "newtons-cradle", "elastic", "momentum"],
  learningObjective:
    "Inspect multi-body elastic momentum transfer and energy bounds through a 5-sphere Newton's cradle.",
  requiredCapabilities: ["rigid-body-3d", "krb", "joints-distance"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "hasKrb", label: "Enable 3D KRB", type: "boolean", default: true },
  ],
  presets: [
    { id: "reference", label: "Reference (KRB ON)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { hasKrb: true }, isReference: true },
    { id: "krb-off", label: "KRB OFF Comparison", seed: 1, dt: 1 / 60, targetSteps: 180, params: { hasKrb: false }, isReference: false },
  ],
  camera: { id: "front", label: "Front", projection: "perspective", position: [0, 3.2, 10], target: [0, 2.8, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "KRB Energy Conservation", href: "research/?article=krb-energy-conservation" }],
  relatedTests: ["cpp/tests/krb_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setVelocityIterations(14);
    world.setPositionIterations(5);
    world.setHasKrb(Boolean(params.hasKrb ?? true));

    const bar = world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.BOX, x: 0, y: 5.0, z: 0, width: 6, height: 0.3, depth: 0.4 });
    ctx.registerVisual({ bodyId: 1, shape: "box", size: [6, 0.3, 0.4], colorHex: 0x475569 });

    const r = 0.45;
    const cord = 3.0;
    for (let i = 0; i < 5; i++) {
      const id = 10 + i;
      const anchorX = (i - 2) * (r * 2 + 0.01);
      const bx = i === 0 ? anchorX - 2.1 : anchorX;
      const by = i === 0 ? 5.0 - Math.sqrt(cord * cord - 2.1 * 2.1) : 5.0 - cord;
      const ball = world.createBody({
        id,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        shape: SHAPES.SPHERE,
        x: bx,
        y: by,
        z: 0,
        radius: r,
        mass: 1.0,
        restitution: 0.99,
        sFriction: 0,
        kFriction: 0,
        canSleep: false,
      });
      ctx.registerVisual({ bodyId: id, shape: "sphere", radius: r, colorHex: i === 0 || i === 4 ? 0xf59e0b : 0x38bdf8 });
      world.createDistanceJoint(bar, ball, {
        anchorA: { x: anchorX, y: 0, z: 0 },
        anchorB: { x: 0, y: 0, z: 0 },
        length: cord,
      });
    }
    const e0 = computeMechanicalEnergy(world, 9.81);
    ctx.setMeta("e0", e0);
    ctx.setMeta("maxEndX", 0);
  },
  measure(ctx) {
    const e = computeMechanicalEnergy(ctx.world, 9.81);
    const e0 = ctx.getMeta<number>("e0") || 1;
    const endBall = ctx.world.getBodyById(14);
    const maxEndX = Math.max(ctx.getMeta<number>("maxEndX") ?? 0, endBall?.x ?? 0);
    ctx.setMeta("maxEndX", maxEndX);
    return { energyRatio: e / e0, maxRightBallX: maxEndX };
  },
  checkInvariants(ctx, step, m) {
    const invs = [
      checkAllBodiesFinite(ctx.world, step),
      {
        id: "cradle-no-blowup",
        label: "Mechanical energy ratio stays bounded (<= 1.08)",
        passed: (m.energyRatio ?? 99) <= 1.08,
        step,
        observed: m.energyRatio ?? 99,
        expected: "<= 1.08",
      },
    ];
    if (step >= 120) {
      invs.push({
        id: "impulse-transmitted",
        label: "Rightmost ball swung outward past x = 2.4 m",
        passed: (m.maxRightBallX ?? 0) > 2.4,
        step,
        observed: m.maxRightBallX ?? 0,
        expected: "> 2.4 m",
        unit: "m",
      });
    }
    return invs;
  },
};

export const freeRotationDzhanibekovScenario: ScenarioDefinition = {
  id: "free-rotation-dzhanibekov",
  revision: 1,
  title: "Dzhanibekov Tennis-Racket Instability (Zero-G)",
  summary:
    "Torque-free asymmetric rigid body spun near its unstable intermediate principal axis, exhibiting periodic 180° flips while conserving rotational kinetic energy and angular momentum.",
  category: "energy",
  tags: ["energy", "dzhanibekov", "inertia", "zero-g", "gyroscopic"],
  learningObjective:
    "Verify Euler's gyroscopic torque term ω × (Iω) reproduces intermediate-axis instability while conserving rotational energy.",
  requiredCapabilities: ["rigid-body-3d"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "spinSpeed", label: "Intermediate axis spin ω_y", type: "number", unit: "rad/s", default: 8.5, min: 3, max: 16, step: 0.5 },
  ],
  presets: [
    { id: "reference", label: "Reference (Intermediate Axis Flip)", seed: 1, dt: 1 / 60, targetSteps: 240, params: { spinSpeed: 8.5 }, isReference: true },
    { id: "fast-flip", label: "Fast Spin (14 rad/s)", seed: 1, dt: 1 / 60, targetSteps: 240, params: { spinSpeed: 14.0 }, isReference: false },
  ],
  camera: { id: "quarter", label: "3/4 View", projection: "perspective", position: [3.8, 3.2, 4.8], target: [0, 2, 0], fov: 44 },
  defaultOverlays: { collisionShapes: true, bodyAxes: true, inertiaAxes: true },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Rigid-Body Inertia & Gyroscopic Coupling", href: "research/?article=rigid-body-inertia-and-compounds" }],
  relatedTests: ["cpp/tests/phase_b_fidelity_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, 0, 0);
    world.createBody({
      id: 10,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      shape: SHAPES.BOX,
      x: 0,
      y: 2.0,
      z: 0,
      wx: 0.12,
      wy: Number(params.spinSpeed ?? 8.5),
      wz: 0.12,
      width: 0.35,
      height: 1.0,
      depth: 2.0,
      mass: 2.0,
      canSleep: false,
    });
    ctx.registerVisual({ bodyId: 10, shape: "box", size: [0.35, 1.0, 2.0], colorHex: 0xf472b6 });
    const e0 = computeMechanicalEnergy(world, 0);
    ctx.setMeta("e0", e0);
    ctx.setMeta("minWy", Number(params.spinSpeed ?? 8.5));
  },
  measure(ctx) {
    const e = computeMechanicalEnergy(ctx.world, 0);
    const e0 = ctx.getMeta<number>("e0") || 1;
    const b = ctx.world.getBodyById(10);
    const minWy = Math.min(ctx.getMeta<number>("minWy") ?? 99, b?.wy ?? 0);
    ctx.setMeta("minWy", minWy);
    return {
      rotationalEnergyDriftPct: (Math.abs(e - e0) / e0) * 100,
      minWy,
    };
  },
  checkInvariants(ctx, step, m) {
    return [
      checkAllBodiesFinite(ctx.world, step),
      {
        id: "rotational-energy-conserved",
        label: "Rotational kinetic energy drift <= 5%",
        passed: (m.rotationalEnergyDriftPct ?? 99) <= 5.0,
        step,
        observed: m.rotationalEnergyDriftPct ?? 99,
        expected: "<= 5.0%",
        unit: "%",
      },
    ];
  },
};

export const gyroscopicPrecessionTopScenario: ScenarioDefinition = {
  id: "gyroscopic-precession-top",
  revision: 1,
  title: "Gyroscopic Precession Spinning Top",
  summary:
    "Rapidly spinning heavy flywheel pivoted off-center on a BallSocketJoint resisting gravity through gyroscopic precession.",
  category: "energy",
  tags: ["energy", "gyroscope", "precession", "inertia", "ball-socket"],
  learningObjective:
    "Observe steady horizontal gyroscopic precession when a spinning rotor experiences gravitational torque.",
  requiredCapabilities: ["rigid-body-3d", "joints-ball-socket"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "spinRate", label: "Flywheel spin rate", type: "number", unit: "rad/s", default: 32, min: 0, max: 60, step: 4 },
  ],
  presets: [
    { id: "reference", label: "Reference (32 rad/s Gyroscope)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { spinRate: 32 }, isReference: true },
    { id: "no-spin", label: "Zero-Spin Control (Drops Immediately)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { spinRate: 0 }, isReference: false },
  ],
  camera: { id: "quarter", label: "3/4 View", projection: "perspective", position: [4.5, 4.2, 6.0], target: [0, 2.2, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Rigid-Body Inertia & Gyroscopic Coupling", href: "research/?article=rigid-body-inertia-and-compounds" }],
  relatedTests: ["cpp/tests/phase_b_fidelity_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    const spin = Number(params.spinRate ?? 32);
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setVelocityIterations(12);
    world.setPositionIterations(4);

    const post = world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.CYLINDER, x: 0, y: 1.2, z: 0, radius: 0.15, halfHeight: 1.2 });
    ctx.registerVisual({ bodyId: 1, shape: "cylinder", radius: 0.15, halfHeight: 1.2, colorHex: 0x64748b });

    const q = quatFromAxisAngle(0, 0, 1, Math.PI / 2);
    const rotor = world.createBody({
      id: 10,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      shape: SHAPES.CYLINDER,
      x: 1.1,
      y: 2.5,
      z: 0,
      qx: q[0],
      qy: q[1],
      qz: q[2],
      qw: q[3],
      wx: spin,
      radius: 0.9,
      halfHeight: 0.18,
      mass: 4.0,
      canSleep: false,
    });
    ctx.registerVisual({ bodyId: 10, shape: "cylinder", radius: 0.9, halfHeight: 0.18, colorHex: 0xf59e0b });

    world.createBallSocketJoint(post, rotor, {
      worldAnchor: { x: 0, y: 2.5, z: 0 },
    });
    ctx.setMeta("spin", spin);
  },
  measure(ctx) {
    const r = ctx.world.getBodyById(10);
    return {
      rotorY: r?.y ?? 0,
      precessionAzimuthRad: r ? Math.atan2(r.z, r.x) : 0,
    };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 90 && (ctx.getMeta<number>("spin") ?? 32) >= 24) {
      invs.push({
        id: "gyro-stays-elevated",
        label: "Spinning gyroscope stays elevated via precession (y > 1.7 m)",
        passed: (m.rotorY ?? 0) > 1.7,
        step,
        observed: m.rotorY ?? 0,
        expected: "> 1.7 m",
        unit: "m",
      });
    }
    return invs;
  },
};

export const rollingVsSlidingRaceScenario: ScenarioDefinition = {
  id: "rolling-vs-sliding-race",
  revision: 1,
  title: "Rolling Sphere vs. Cylinder vs. Sliding Box Race",
  summary:
    "Downhill race comparing rotational inertia partitioning: frictionless box (a = g sin θ), solid sphere (5/7 g sin θ), and solid cylinder (2/3 g sin θ).",
  category: "energy",
  tags: ["energy", "rolling", "inertia", "ramp", "race"],
  learningObjective:
    "Verify rotational kinetic energy partitioning matches exact analytical downhill acceleration order.",
  requiredCapabilities: ["rigid-body-3d"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "slopeDeg", label: "Ramp angle", type: "number", unit: "deg", default: 20, min: 10, max: 35, step: 5 },
  ],
  presets: [
    { id: "reference", label: "Reference (20° Incline)", seed: 1, dt: 1 / 60, targetSteps: 160, params: { slopeDeg: 20 }, isReference: true },
    { id: "steep-slope", label: "Steep 30° Incline", seed: 1, dt: 1 / 60, targetSteps: 140, params: { slopeDeg: 30 }, isReference: false },
  ],
  camera: { id: "side", label: "Side 3/4", projection: "perspective", position: [3, 6.5, 14], target: [1, 2.5, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Rigid-Body Inertia Research", href: "research/?article=rigid-body-inertia-and-compounds" }],
  relatedTests: ["cpp/tests/phase_b_fidelity_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    const rad = (Number(params.slopeDeg ?? 20) * Math.PI) / 180;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    const qRamp = quatFromAxisAngle(0, 0, 1, -rad);
    const nx = Math.sin(rad);
    const ny = Math.cos(rad);
    const tx = Math.cos(rad);
    const ty = -Math.sin(rad);

    // Frictionless ramp lane for box (z = -2.4), high-friction lanes for sphere (z = 0) and cylinder (z = +2.4)
    const lanes = [
      { id: 1, z: -2.4, mu: 0.0 },
      { id: 2, z: 0.0, mu: 0.8 },
      { id: 3, z: 2.4, mu: 0.8 },
    ];
    for (const l of lanes) {
      world.createBody({
        id: l.id,
        type: BODY_TYPES.FIXED_OBJECT,
        shape: SHAPES.BOX,
        x: 0,
        y: 3.5,
        z: l.z,
        qx: qRamp[0],
        qy: qRamp[1],
        qz: qRamp[2],
        qw: qRamp[3],
        width: 18,
        height: 0.4,
        depth: 1.8,
        sFriction: l.mu,
        kFriction: l.mu,
      });
      ctx.registerVisual({ bodyId: l.id, shape: "box", size: [18, 0.4, 1.8], colorHex: 0x334155 });
    }

    const s0 = -7.0;
    const bx = s0 * tx + 0.72 * nx;
    const by = 3.5 + s0 * ty + 0.72 * ny;

    // Sliding frictionless box
    world.createBody({ id: 10, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.BOX, x: bx, y: by, z: -2.4, qx: qRamp[0], qy: qRamp[1], qz: qRamp[2], qw: qRamp[3], width: 1.0, height: 1.0, depth: 1.0, mass: 2.0, sFriction: 0, kFriction: 0, canSleep: false });
    ctx.registerVisual({ bodyId: 10, shape: "box", size: [1, 1, 1], colorHex: 0xf43f5e });

    // Rolling solid sphere
    world.createBody({ id: 11, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.SPHERE, x: bx, y: by, z: 0.0, radius: 0.5, mass: 2.0, sFriction: 0.8, kFriction: 0.8, canSleep: false });
    ctx.registerVisual({ bodyId: 11, shape: "sphere", radius: 0.5, colorHex: 0x38bdf8 });

    // Rolling solid cylinder (axis aligned to Z)
    const qCyl = quatFromAxisAngle(1, 0, 0, Math.PI / 2);
    world.createBody({ id: 12, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.CYLINDER, x: bx, y: by, z: 2.4, qx: qCyl[0], qy: qCyl[1], qz: qCyl[2], qw: qCyl[3], radius: 0.5, halfHeight: 0.45, mass: 2.0, sFriction: 0.8, kFriction: 0.8, canSleep: false });
    ctx.registerVisual({ bodyId: 12, shape: "cylinder", radius: 0.5, halfHeight: 0.45, colorHex: 0x34d399 });
  },
  measure(ctx) {
    return {
      boxX: ctx.world.getBodyById(10)?.x ?? 0,
      sphereX: ctx.world.getBodyById(11)?.x ?? 0,
      cylinderX: ctx.world.getBodyById(12)?.x ?? 0,
    };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 120) {
      invs.push({
        id: "inertia-race-order",
        label: "Sliding box leads rolling sphere, which leads rolling cylinder",
        passed: (m.boxX ?? 0) > (m.sphereX ?? 0) && (m.sphereX ?? 0) > (m.cylinderX ?? 0) - 0.15,
        step,
        observed: (m.boxX ?? 0) - (m.sphereX ?? 0),
        expected: "boxX > sphereX >= cylX",
        unit: "m",
      });
    }
    return invs;
  },
};

export const elasticBilliardsBreakScenario: ScenarioDefinition = {
  id: "elastic-billiards-break",
  revision: 1,
  title: "Elastic Billiards Break (10-Ball Rack)",
  summary:
    "High-speed cue sphere breaking a tight 10-ball triangular rack on a frictionless table with 3D KRB preventing energy amplification in simultaneous multi-sphere collisions.",
  category: "energy",
  tags: ["energy", "krb", "billiards", "elastic", "spheres"],
  learningObjective:
    "Verify multi-body simultaneous elastic impact stability and KRB energy conservation during a 10-ball break.",
  requiredCapabilities: ["rigid-body-3d", "krb"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "hasKrb", label: "Enable 3D KRB", type: "boolean", default: true },
    { key: "cueSpeed", label: "Cue break speed", type: "number", unit: "m/s", default: 12.0, min: 4, max: 20, step: 2 },
  ],
  presets: [
    { id: "reference", label: "Reference (KRB ON, 12 m/s)", seed: 1, dt: 1 / 60, targetSteps: 160, params: { hasKrb: true, cueSpeed: 12.0 }, isReference: true },
    { id: "krb-off", label: "KRB OFF Comparison", seed: 1, dt: 1 / 60, targetSteps: 160, params: { hasKrb: false, cueSpeed: 12.0 }, isReference: false },
  ],
  camera: { id: "top", label: "Table 3/4", projection: "perspective", position: [0, 9.5, 9.5], target: [0.5, 0.5, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "KRB Energy Conservation", href: "research/?article=krb-energy-conservation" }],
  relatedTests: ["cpp/tests/krb_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setHasKrb(Boolean(params.hasKrb ?? true));

    // Table floor + 4 cushion rails
    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE, nx: 0, ny: 1, nz: 0, sFriction: 0.02, kFriction: 0.02, restitution: 0.0 });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x0f5132 });
    const rails: Array<[number, number, number, number, number, number]> = [
      [2, -7.5, 0.5, 0, 0.5, 1.0, 9.0],
      [3, 7.5, 0.5, 0, 0.5, 1.0, 9.0],
      [4, 0, 0.5, -4.5, 15.5, 1.0, 0.5],
      [5, 0, 0.5, 4.5, 15.5, 1.0, 0.5],
    ].map((r) => [r[0], r[1], r[2], r[3], r[4], r[6]] as [number, number, number, number, number, number]);
    const railDefs: Array<[number, number, number, number, [number, number, number]]> = [
      [2, -7.5, 0.5, 0, [0.5, 1.0, 9.0]],
      [3, 7.5, 0.5, 0, [0.5, 1.0, 9.0]],
      [4, 0, 0.5, -4.5, [15.5, 1.0, 0.5]],
      [5, 0, 0.5, 4.5, [15.5, 1.0, 0.5]],
    ];
    void rails;
    for (const [id, x, y, z, sz] of railDefs) {
      world.createBody({ id, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.BOX, x, y, z, width: sz[0], height: sz[1], depth: sz[2], restitution: 0.92, sFriction: 0.02, kFriction: 0.02 });
      ctx.registerVisual({ bodyId: id, shape: "box", size: sz, colorHex: 0x334155 });
    }

    const r = 0.36;
    world.createBody({
      id: 10,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      shape: SHAPES.SPHERE,
      x: -4.5,
      y: r,
      z: 0,
      vx: Number(params.cueSpeed ?? 12.0),
      radius: r,
      mass: 1.0,
      restitution: 0.96,
      sFriction: 0.02,
      kFriction: 0.02,
      canSleep: false,
    });
    ctx.registerVisual({ bodyId: 10, shape: "sphere", radius: r, colorHex: 0xf8fafc });

    let nextId = 20;
    const dx = r * 2.02 * Math.cos(Math.PI / 6);
    const dz = r * 2.02;
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col <= row; col++) {
        const id = nextId++;
        world.createBody({
          id,
          type: BODY_TYPES.DYNAMIC_OBJECT,
          shape: SHAPES.SPHERE,
          x: 1.0 + row * dx,
          y: r,
          z: (col - row * 0.5) * dz,
          radius: r,
          mass: 1.0,
          restitution: 0.96,
          sFriction: 0.02,
          kFriction: 0.02,
          canSleep: false,
        });
        ctx.registerVisual({ bodyId: id, shape: "sphere", radius: r, colorHex: row % 2 === 0 ? 0xf59e0b : 0x38bdf8 });
      }
    }
    const e0 = computeMechanicalEnergy(world, 9.81);
    ctx.setMeta("e0", e0);
  },
  measure(ctx) {
    const e = computeMechanicalEnergy(ctx.world, 9.81);
    const e0 = ctx.getMeta<number>("e0") || 1;
    let moving = 0;
    for (let id = 20; id < 30; id++) {
      const b = ctx.world.getBodyById(id);
      if (b && Math.hypot(b.vx, b.vz) > 0.3) moving++;
    }
    return { energyRatio: e / e0, scatteredBalls: moving };
  },
  checkInvariants(ctx, step, m) {
    return [
      checkAllBodiesFinite(ctx.world, step),
      {
        id: "billiards-energy-bounded",
        label: "Total mechanical energy ratio stays <= 1.06",
        passed: (m.energyRatio ?? 99) <= 1.06,
        step,
        observed: m.energyRatio ?? 99,
        expected: "<= 1.06",
      },
    ];
  },
};

export const ENERGY_EXTRA_SCENARIOS: ScenarioDefinition[] = [
  newtonsCradleFiveBallScenario,
  freeRotationDzhanibekovScenario,
  gyroscopicPrecessionTopScenario,
  rollingVsSlidingRaceScenario,
  elasticBilliardsBreakScenario,
];
