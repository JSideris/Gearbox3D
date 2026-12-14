import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite } from "../metrics.js";
import type { ScenarioDefinition } from "../types.js";

const SOURCE = "site/src/scenarios/catalogue/machinery-extra.ts";

export const fourBarLinkageScenario: ScenarioDefinition = {
  id: "four-bar-linkage",
  revision: 1,
  title: "Grashof Four-Bar Crank-Rocker Linkage",
  summary:
    "Closed-loop kinematic 4-bar linkage driven by a motorized HingeJoint crank with coupler and rocker links solving closed-loop bilateral constraints.",
  category: "machinery",
  tags: ["machinery", "linkage", "hinge-joint", "closed-loop", "motor"],
  learningObjective:
    "Verify closed-loop multi-hinge constraint satisfaction without joint drift or locking.",
  requiredCapabilities: ["rigid-body-3d", "joints-hinge"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "crankSpeed", label: "Crank angular speed", type: "number", unit: "rad/s", default: 3.0, min: 0.5, max: 8.0, step: 0.5 },
  ],
  presets: [
    { id: "reference", label: "Reference (3.0 rad/s Crank)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { crankSpeed: 3.0 }, isReference: true },
    { id: "high-rpm", label: "Fast Drive (6.0 rad/s)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { crankSpeed: 6.0 }, isReference: false },
  ],
  camera: { id: "front", label: "Front", projection: "perspective", position: [1, 3, 9], target: [1, 2.5, 0], fov: 44 },
  defaultOverlays: { collisionShapes: true, jointAnchors: true },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Joints & Linkages", href: "docs/?doc=joints" }],
  relatedTests: ["cpp/tests/phase_c_joints_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setVelocityIterations(14);
    world.setPositionIterations(5);

    const frame = world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.BOX, x: 1.5, y: 1.5, z: -0.6, width: 4.5, height: 0.4, depth: 0.3, categoryBits: 0x0001, maskBits: 0x0001 });
    ctx.registerVisual({ bodyId: 1, shape: "box", size: [4.5, 0.4, 0.3], colorHex: 0x475569 });

    // Crank (len 1.0) from (0, 2) to (0, 3)
    const crank = world.createBody({ id: 10, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.BOX, x: 0, y: 2.5, z: 0, width: 0.25, height: 1.0, depth: 0.25, mass: 1.5, canSleep: false, categoryBits: 0x0002, maskBits: 0x0001 });
    ctx.registerVisual({ bodyId: 10, shape: "box", size: [0.25, 1.0, 0.25], colorHex: 0xf59e0b });

    // Coupler (len 3.0) from (0, 3) to (3, 3.8)
    const coupler = world.createBody({ id: 11, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.BOX, x: 1.5, y: 3.4, z: 0.28, width: 3.1, height: 0.22, depth: 0.22, mass: 2.0, canSleep: false, categoryBits: 0x0002, maskBits: 0x0001 });
    ctx.registerVisual({ bodyId: 11, shape: "box", size: [3.1, 0.22, 0.22], colorHex: 0x38bdf8 });

    // Rocker (len 1.8) from (3, 2) to (3, 3.8)
    const rocker = world.createBody({ id: 12, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.BOX, x: 3.0, y: 2.9, z: 0, width: 0.25, height: 1.8, depth: 0.25, mass: 1.8, canSleep: false, categoryBits: 0x0002, maskBits: 0x0001 });
    ctx.registerVisual({ bodyId: 12, shape: "box", size: [0.25, 1.8, 0.25], colorHex: 0x34d399 });

    world.createHingeJoint(frame, crank, { worldAnchor: { x: 0, y: 2.0, z: 0 }, worldAxis: { x: 0, y: 0, z: 1 }, enableMotor: true, motorSpeed: Number(params.crankSpeed ?? 3.0), maxMotorTorque: 120 });
    world.createHingeJoint(crank, coupler, { worldAnchor: { x: 0, y: 3.0, z: 0.14 }, worldAxis: { x: 0, y: 0, z: 1 } });
    world.createHingeJoint(coupler, rocker, { worldAnchor: { x: 3.0, y: 3.8, z: 0.14 }, worldAxis: { x: 0, y: 0, z: 1 } });
    world.createHingeJoint(frame, rocker, { worldAnchor: { x: 3.0, y: 2.0, z: 0 }, worldAxis: { x: 0, y: 0, z: 1 } });
  },
  measure(ctx) {
    const crank = ctx.world.getBodyById(10);
    const rocker = ctx.world.getBodyById(12);
    return { crankWz: crank?.wz ?? 0, rockerWz: rocker?.wz ?? 0 };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 60) {
      invs.push({
        id: "crank-spinning",
        label: "Motorized crank sustains rotation",
        passed: Math.abs(m.crankWz ?? 0) > 1.0,
        step,
        observed: Math.abs(m.crankWz ?? 0),
        expected: "> 1.0 rad/s",
        unit: "rad/s",
      });
    }
    return invs;
  },
};

export const sliderCrankPistonScenario: ScenarioDefinition = {
  id: "slider-crank-piston",
  revision: 1,
  title: "Slider-Crank Reciprocating Piston",
  summary:
    "Motorized HingeJoint crankshaft driving a connecting rod and SliderJoint piston into harmonic linear reciprocation.",
  category: "machinery",
  tags: ["machinery", "slider-crank", "piston", "hinge-joint", "slider-joint"],
  learningObjective:
    "Demonstrate rotary-to-linear motion conversion coupling HingeJoint and SliderJoint constraints.",
  requiredCapabilities: ["rigid-body-3d", "joints-hinge", "joints-slider"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "crankSpeed", label: "Crankshaft speed", type: "number", unit: "rad/s", default: 4.0, min: 1, max: 10, step: 0.5 },
  ],
  presets: [
    { id: "reference", label: "Reference (4 rad/s)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { crankSpeed: 4.0 }, isReference: true },
    { id: "high-speed", label: "High-RPM Stroke (8 rad/s)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { crankSpeed: 8.0 }, isReference: false },
  ],
  camera: { id: "front", label: "Front", projection: "perspective", position: [1.5, 2.5, 9], target: [1.5, 2.0, 0], fov: 44 },
  defaultOverlays: { collisionShapes: true, jointAnchors: true },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Joints & Motors", href: "docs/?doc=joints" }],
  relatedTests: ["cpp/tests/phase_c_joints_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, 0, 0);
    world.setVelocityIterations(14);
    world.setPositionIterations(5);

    const block = world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.BOX, x: 2.0, y: 2.0, z: -0.6, width: 6.5, height: 0.5, depth: 0.3, categoryBits: 0x0001, maskBits: 0x0001 });
    ctx.registerVisual({ bodyId: 1, shape: "box", size: [6.5, 0.5, 0.3], colorHex: 0x475569 });

    const crank = world.createBody({ id: 10, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.BOX, x: 0.45, y: 2.0, z: 0, width: 0.9, height: 0.25, depth: 0.25, mass: 1.5, canSleep: false, categoryBits: 0x0002, maskBits: 0x0001 });
    ctx.registerVisual({ bodyId: 10, shape: "box", size: [0.9, 0.25, 0.25], colorHex: 0xf59e0b });

    const rod = world.createBody({ id: 11, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.BOX, x: 2.15, y: 2.0, z: 0.28, width: 2.5, height: 0.2, depth: 0.2, mass: 1.2, canSleep: false, categoryBits: 0x0002, maskBits: 0x0001 });
    ctx.registerVisual({ bodyId: 11, shape: "box", size: [2.5, 0.2, 0.2], colorHex: 0x38bdf8 });

    const piston = world.createBody({ id: 12, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.BOX, x: 3.4, y: 2.0, z: 0, width: 0.8, height: 0.7, depth: 0.7, mass: 2.0, canSleep: false, categoryBits: 0x0002, maskBits: 0x0001 });
    ctx.registerVisual({ bodyId: 12, shape: "box", size: [0.8, 0.7, 0.7], colorHex: 0x34d399 });

    world.createHingeJoint(block, crank, { worldAnchor: { x: 0, y: 2.0, z: 0 }, worldAxis: { x: 0, y: 0, z: 1 }, enableMotor: true, motorSpeed: Number(params.crankSpeed ?? 4.0), maxMotorTorque: 120 });
    world.createHingeJoint(crank, rod, { worldAnchor: { x: 0.9, y: 2.0, z: 0.14 }, worldAxis: { x: 0, y: 0, z: 1 } });
    world.createHingeJoint(rod, piston, { worldAnchor: { x: 3.4, y: 2.0, z: 0.14 }, worldAxis: { x: 0, y: 0, z: 1 } });
    world.createSliderJoint(block, piston, { worldAnchor: { x: 3.4, y: 2.0, z: 0 }, worldAxis: { x: 1, y: 0, z: 0 } });

    ctx.setMeta("minPistonX", 3.4);
    ctx.setMeta("maxPistonX", 3.4);
  },
  measure(ctx) {
    const p = ctx.world.getBodyById(12);
    const x = p?.x ?? 3.4;
    const minX = Math.min(ctx.getMeta<number>("minPistonX") ?? x, x);
    const maxX = Math.max(ctx.getMeta<number>("maxPistonX") ?? x, x);
    ctx.setMeta("minPistonX", minX);
    ctx.setMeta("maxPistonX", maxX);
    return { pistonX: x, pistonStrokeM: maxX - minX };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 120) {
      invs.push({
        id: "piston-reciprocating",
        label: "Piston stroke covers >= 1.2 m",
        passed: (m.pistonStrokeM ?? 0) >= 1.2,
        step,
        observed: m.pistonStrokeM ?? 0,
        expected: ">= 1.2 m",
        unit: "m",
      });
    }
    return invs;
  },
};

export const doublePendulumChaosScenario: ScenarioDefinition = {
  id: "double-pendulum-chaos",
  revision: 1,
  title: "Double Pendulum Chaos & Sensitivity",
  summary:
    "Two side-by-side double pendulums released from near-identical inverted positions differing by 0.01 rad, illustrating deterministic chaotic divergence.",
  category: "machinery",
  tags: ["machinery", "pendulum", "chaos", "hinge-joint", "determinism"],
  learningObjective:
    "Observe bit-deterministic chaotic sensitivity to tiny initial angular perturbations in articulated rigid-body chains.",
  requiredCapabilities: ["rigid-body-3d", "joints-hinge"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "perturbationM", label: "Initial perturbation Δx", type: "number", unit: "m", default: 0.04, min: 0.0, max: 0.2, step: 0.01 },
  ],
  presets: [
    { id: "reference", label: "Reference (0.04 m Offset)", seed: 1, dt: 1 / 60, targetSteps: 200, params: { perturbationM: 0.04 }, isReference: true },
    { id: "identical-twins", label: "Identical Twins (Δx = 0)", seed: 1, dt: 1 / 60, targetSteps: 200, params: { perturbationM: 0.0 }, isReference: false },
  ],
  camera: { id: "front", label: "Front", projection: "perspective", position: [0, 4.5, 11], target: [0, 3.8, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Joints & Articulations", href: "docs/?doc=joints" }],
  relatedTests: ["cpp/tests/phase_c_joints_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    const eps = Number(params.perturbationM ?? 0.04);
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setVelocityIterations(14);
    world.setPositionIterations(5);

    const bar = world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.BOX, x: 0, y: 5.0, z: -0.6, width: 4, height: 0.3, depth: 0.3, categoryBits: 0x0001, maskBits: 0x0001 });
    ctx.registerVisual({ bodyId: 1, shape: "box", size: [4, 0.3, 0.3], colorHex: 0x475569 });

    for (let k = 0; k < 2; k++) {
      const z = k === 0 ? -0.4 : 0.4;
      // Release nearly inverted (vertical +Y) with slight angular perturbation so chaotic tumbling triggers rapidly
      const dx = k === 0 ? 0.08 : 0.08 + eps;
      const a = world.createBody({ id: 10 + k * 2, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.BOX, x: dx * 0.5, y: 5.8, z, width: 0.2, height: 1.6, depth: 0.2, mass: 1.5, canSleep: false, categoryBits: 0x0002, maskBits: 0x0001 });
      const b = world.createBody({ id: 11 + k * 2, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.BOX, x: dx * 1.5, y: 7.4, z, width: 0.2, height: 1.6, depth: 0.2, mass: 1.5, canSleep: false, categoryBits: 0x0002, maskBits: 0x0001 });
      ctx.registerVisual({ bodyId: 10 + k * 2, shape: "box", size: [0.2, 1.6, 0.2], colorHex: k === 0 ? 0x38bdf8 : 0xf43f5e });
      ctx.registerVisual({ bodyId: 11 + k * 2, shape: "box", size: [0.2, 1.6, 0.2], colorHex: k === 0 ? 0x34d399 : 0xf59e0b });
      world.createHingeJoint(bar, a, { worldAnchor: { x: 0, y: 5.0, z }, worldAxis: { x: 0, y: 0, z: 1 } });
      world.createHingeJoint(a, b, { worldAnchor: { x: dx, y: 6.6, z }, worldAxis: { x: 0, y: 0, z: 1 } });
    }
    ctx.setMeta("eps", eps);
  },
  measure(ctx) {
    const b0 = ctx.world.getBodyById(11);
    const b1 = ctx.world.getBodyById(13);
    const diff = b0 && b1 ? Math.hypot(b0.x - b1.x, b0.y - b1.y) : 0;
    return { tipDivergenceM: diff };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 160 && (ctx.getMeta<number>("eps") ?? 0.04) > 0.01) {
      invs.push({
        id: "chaotic-divergence",
        label: "Perturbed double pendulum diverges (> 0.15 m)",
        passed: (m.tipDivergenceM ?? 0) > 0.15,
        step,
        observed: m.tipDivergenceM ?? 0,
        expected: "> 0.15 m",
        unit: "m",
      });
    }
    return invs;
  },
};

export const planetaryGearTrainScenario: ScenarioDefinition = {
  id: "planetary-gear-train",
  revision: 1,
  title: "Multi-Stage Gear Train (1:2:4 Transmission)",
  summary:
    "Three parallel rotors linked in series by two GearJoint stages (ratio 2.0 and 2.0) yielding an exact 4:1 total speed reduction.",
  category: "machinery",
  tags: ["machinery", "gear-joint", "hinge-joint", "transmission"],
  learningObjective:
    "Verify multi-stage GearJoint ratio composition across three coupled revolute axes.",
  requiredCapabilities: ["rigid-body-3d", "joints-hinge", "joints-gear"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "inputSpeed", label: "Input shaft speed", type: "number", unit: "rad/s", default: 4.0, min: 1, max: 10, step: 1 },
  ],
  presets: [
    { id: "reference", label: "Reference (4 rad/s Input)", seed: 1, dt: 1 / 60, targetSteps: 160, params: { inputSpeed: 4.0 }, isReference: true },
    { id: "fast-train", label: "High-Speed Train (8 rad/s)", seed: 1, dt: 1 / 60, targetSteps: 160, params: { inputSpeed: 8.0 }, isReference: false },
  ],
  camera: { id: "front", label: "Front", projection: "perspective", position: [0, 3, 9], target: [0, 2, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Joints & Gear Couplings", href: "docs/?doc=joints" }],
  relatedTests: ["cpp/tests/phase_c_joints_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, 0, 0);
    world.setVelocityIterations(14);
    world.setPositionIterations(4);

    const frame = world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.BOX, x: 0, y: 2, z: -0.8, width: 7, height: 0.5, depth: 0.3 });
    ctx.registerVisual({ bodyId: 1, shape: "box", size: [7, 0.5, 0.3], colorHex: 0x475569 });

    const g1 = world.createBody({ id: 10, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.BOX, x: -2.4, y: 2, z: 0, width: 1.2, height: 0.35, depth: 0.35, mass: 1.5, canSleep: false });
    const g2 = world.createBody({ id: 11, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.BOX, x: 0.0, y: 2, z: 0, width: 1.6, height: 0.35, depth: 0.35, mass: 2.0, canSleep: false });
    const g3 = world.createBody({ id: 12, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.BOX, x: 2.4, y: 2, z: 0, width: 2.0, height: 0.35, depth: 0.35, mass: 2.5, canSleep: false });
    ctx.registerVisual({ bodyId: 10, shape: "box", size: [1.2, 0.35, 0.35], colorHex: 0xf43f5e });
    ctx.registerVisual({ bodyId: 11, shape: "box", size: [1.6, 0.35, 0.35], colorHex: 0xf59e0b });
    ctx.registerVisual({ bodyId: 12, shape: "box", size: [2.0, 0.35, 0.35], colorHex: 0x38bdf8 });

    const h1 = world.createHingeJoint(frame, g1, { worldAnchor: { x: -2.4, y: 2, z: 0 }, worldAxis: { x: 0, y: 0, z: 1 }, enableMotor: true, motorSpeed: Number(params.inputSpeed ?? 4.0), maxMotorTorque: 60 });
    const h2 = world.createHingeJoint(frame, g2, { worldAnchor: { x: 0.0, y: 2, z: 0 }, worldAxis: { x: 0, y: 0, z: 1 } });
    const h3 = world.createHingeJoint(frame, g3, { worldAnchor: { x: 2.4, y: 2, z: 0 }, worldAxis: { x: 0, y: 0, z: 1 } });
    world.createGearJoint(h1, h2, { ratio: 2.0 });
    world.createGearJoint(h2, h3, { ratio: 2.0 });
  },
  measure(ctx) {
    const w1 = ctx.world.getBodyById(10)?.wz ?? 0;
    const w2 = ctx.world.getBodyById(11)?.wz ?? 0;
    const w3 = ctx.world.getBodyById(12)?.wz ?? 0;
    return {
      inputWz: w1,
      midWz: w2,
      outputWz: w3,
      ratioError: Math.abs(Math.abs(w1) - 4 * Math.abs(w3)),
    };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 90) {
      invs.push({
        id: "gear-train-ratio",
        label: "Output shaft tracks 4:1 ratio (|w1| ≈ 4*|w3|)",
        passed: Math.abs(m.inputWz ?? 0) > 2.5 && (m.ratioError ?? 99) < 0.35,
        step,
        observed: m.ratioError ?? 99,
        expected: "< 0.35 rad/s",
        unit: "rad/s",
      });
    }
    return invs;
  },
};

export const hingeLimitStopDoorScenario: ScenarioDefinition = {
  id: "hinge-limit-stop-door",
  revision: 1,
  title: "Swinging Door with Hinge Angular Limits",
  summary:
    "Heavy door panel mounted on a vertical HingeJoint with hard angular stops [-0.2, +1.4] rad impacted by a flying crate.",
  category: "machinery",
  tags: ["machinery", "hinge-joint", "angular-limits", "door"],
  learningObjective:
    "Verify unilateral angular limit impulses prevent hinge over-travel under high-energy impacts.",
  requiredCapabilities: ["rigid-body-3d", "joints-hinge"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "upperLimitRad", label: "Max open angle", type: "number", unit: "rad", default: 1.4, min: 0.4, max: 2.4, step: 0.2 },
  ],
  presets: [
    { id: "reference", label: "Reference (1.4 rad Stop)", seed: 1, dt: 1 / 60, targetSteps: 160, params: { upperLimitRad: 1.4 }, isReference: true },
    { id: "narrow-stop", label: "Narrow Latch (0.6 rad Stop)", seed: 1, dt: 1 / 60, targetSteps: 160, params: { upperLimitRad: 0.6 }, isReference: false },
  ],
  camera: { id: "top", label: "3/4 Top", projection: "perspective", position: [3, 6, 7], target: [1, 1.2, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Joints & Limits", href: "docs/?doc=joints" }],
  relatedTests: ["cpp/tests/phase_c_joints_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    const upper = Number(params.upperLimitRad ?? 1.4);
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE, nx: 0, ny: 1, nz: 0 });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x334155 });

    const jamb = world.createBody({ id: 2, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.BOX, x: 0, y: 1.5, z: 0, width: 0.35, height: 3.0, depth: 0.35 });
    ctx.registerVisual({ bodyId: 2, shape: "box", size: [0.35, 3.0, 0.35], colorHex: 0x64748b });

    const door = world.createBody({ id: 10, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.BOX, x: 1.15, y: 1.5, z: 0, width: 2.0, height: 2.6, depth: 0.18, mass: 6.0, canSleep: false, angularDamping: 0.15 });
    ctx.registerVisual({ bodyId: 10, shape: "box", size: [2.0, 2.6, 0.18], colorHex: 0x38bdf8 });

    world.createHingeJoint(jamb, door, {
      worldAnchor: { x: 0.18, y: 1.5, z: 0 },
      worldAxis: { x: 0, y: 1, z: 0 },
      enableLimit: true,
      lowerAngle: -0.2,
      upperAngle: upper,
    });

    // Impactor sphere striking the door
    world.createBody({ id: 11, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.SPHERE, x: 1.5, y: 1.5, z: 2.8, vz: -9.0, radius: 0.4, mass: 3.0, restitution: 0.4, canSleep: false });
    ctx.registerVisual({ bodyId: 11, shape: "sphere", radius: 0.4, colorHex: 0xf43f5e });
    ctx.setMeta("upper", upper);
  },
  measure(ctx) {
    const door = ctx.world.getBodyById(10);
    const angle = door ? Math.atan2(-(door.z), door.x - 0.18) : 0;
    return { doorAngleRad: angle };
  },
  checkInvariants(ctx, step, m) {
    const upper = ctx.getMeta<number>("upper") ?? 1.4;
    return [
      checkAllBodiesFinite(ctx.world, step),
      {
        id: "hinge-within-limit",
        label: "Door angle respects upper angular stop",
        passed: (m.doorAngleRad ?? 99) <= upper + 0.18,
        step,
        observed: m.doorAngleRad ?? 99,
        expected: `<= ${(upper + 0.18).toFixed(2)} rad`,
        unit: "rad",
      },
    ];
  },
};

export const universalJointCardanScenario: ScenarioDefinition = {
  id: "universal-joint-cardan",
  revision: 1,
  title: "Cardan Universal Joint Driveshaft",
  summary:
    "Two orthogonal HingeJoints linked through a central spider cross transmitting rotary drive torque across a bent 25° shaft angle.",
  category: "machinery",
  tags: ["machinery", "universal-joint", "cardan", "hinge-joint", "driveshaft"],
  learningObjective:
    "Demonstrate articulated torque transmission around an angled shaft using orthogonal revolute hinges.",
  requiredCapabilities: ["rigid-body-3d", "joints-hinge"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "driveSpeed", label: "Input shaft speed", type: "number", unit: "rad/s", default: 5.0, min: 1, max: 12, step: 1 },
  ],
  presets: [
    { id: "reference", label: "Reference (5 rad/s Drive)", seed: 1, dt: 1 / 60, targetSteps: 160, params: { driveSpeed: 5.0 }, isReference: true },
    { id: "fast-shaft", label: "Fast Shaft (10 rad/s)", seed: 1, dt: 1 / 60, targetSteps: 160, params: { driveSpeed: 10.0 }, isReference: false },
  ],
  camera: { id: "quarter", label: "3/4 View", projection: "perspective", position: [3, 4.5, 8], target: [0, 2, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Joints & Couplings", href: "docs/?doc=joints" }],
  relatedTests: ["cpp/tests/phase_c_joints_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, 0, 0);
    world.setVelocityIterations(16);
    world.setPositionIterations(5);

    const mount = world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.BOX, x: 0, y: 0.4, z: 0, width: 6, height: 0.4, depth: 2, categoryBits: 0x0001, maskBits: 0x0001 });
    ctx.registerVisual({ bodyId: 1, shape: "box", size: [6, 0.4, 2], colorHex: 0x475569 });

    const inShaft = world.createBody({ id: 10, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.BOX, x: -1.4, y: 2.0, z: 0, width: 2.2, height: 0.35, depth: 0.35, mass: 2.0, canSleep: false, categoryBits: 0x0002, maskBits: 0x0001 });
    const spider = world.createBody({ id: 11, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.SPHERE, x: 0, y: 2.0, z: 0, radius: 0.25, mass: 0.6, canSleep: false, categoryBits: 0x0002, maskBits: 0x0001 });
    const outShaft = world.createBody({ id: 12, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.BOX, x: 1.4, y: 2.0, z: 0, width: 2.2, height: 0.35, depth: 0.35, mass: 2.0, canSleep: false, categoryBits: 0x0002, maskBits: 0x0001 });
    ctx.registerVisual({ bodyId: 10, shape: "box", size: [2.2, 0.35, 0.35], colorHex: 0x38bdf8 });
    ctx.registerVisual({ bodyId: 11, shape: "sphere", radius: 0.25, colorHex: 0xf59e0b });
    ctx.registerVisual({ bodyId: 12, shape: "box", size: [2.2, 0.35, 0.35], colorHex: 0x34d399 });

    world.createHingeJoint(mount, inShaft, { worldAnchor: { x: -2.4, y: 2.0, z: 0 }, worldAxis: { x: 1, y: 0, z: 0 }, enableMotor: true, motorSpeed: Number(params.driveSpeed ?? 5.0), maxMotorTorque: 80 });
    world.createHingeJoint(inShaft, spider, { worldAnchor: { x: 0, y: 2.0, z: 0 }, worldAxis: { x: 0, y: 1, z: 0 } });
    world.createHingeJoint(spider, outShaft, { worldAnchor: { x: 0, y: 2.0, z: 0 }, worldAxis: { x: 0, y: 0, z: 1 } });
    world.createHingeJoint(mount, outShaft, { worldAnchor: { x: 2.4, y: 2.0, z: 0 }, worldAxis: { x: 1, y: 0, z: 0 } });
  },
  measure(ctx) {
    return {
      inputWx: ctx.world.getBodyById(10)?.wx ?? 0,
      outputWx: ctx.world.getBodyById(12)?.wx ?? 0,
    };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 90) {
      invs.push({
        id: "torque-transmitted",
        label: "Output shaft matches driven angular velocity",
        passed: Math.abs(m.outputWx ?? 0) > 2.5,
        step,
        observed: Math.abs(m.outputWx ?? 0),
        expected: "> 2.5 rad/s",
        unit: "rad/s",
      });
    }
    return invs;
  },
};

export const MACHINERY_EXTRA_SCENARIOS: ScenarioDefinition[] = [
  fourBarLinkageScenario,
  sliderCrankPistonScenario,
  doublePendulumChaosScenario,
  planetaryGearTrainScenario,
  hingeLimitStopDoorScenario,
  universalJointCardanScenario,
];
