import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite, quatFromAxisAngle } from "../metrics.js";
import type { ScenarioDefinition } from "../types.js";

const SOURCE = "site/src/scenarios/catalogue/aerodynamics-extra.ts";

export const terminalVelocityDragDropScenario: ScenarioDefinition = {
  id: "terminal-velocity-drag-drop",
  revision: 1,
  title: "Terminal Velocity Drag Drop (Analytical)",
  summary:
    "Two spheres dropped side-by-side—one with quadratic aerodynamic drag (Cd=0.47) and one in vacuum control—verifying convergence to analytical terminal speed.",
  category: "aerodynamics",
  tags: ["aerodynamics", "drag", "terminal-velocity", "fluids"],
  learningObjective:
    "Compare quadratic aerodynamic drag deceleration against analytical v_t = sqrt(2mg / (ρ Cd A)).",
  requiredCapabilities: ["rigid-body-3d", "aerodynamics"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "cd", label: "Drag coefficient Cd", type: "number", default: 0.47, min: 0.1, max: 1.5, step: 0.1 },
  ],
  presets: [
    { id: "reference", label: "Reference (Sphere Cd = 0.47)", seed: 1, dt: 1 / 60, targetSteps: 220, params: { cd: 0.47 }, isReference: true },
    { id: "bluff-cd", label: "High-Drag Bluff (Cd = 1.2)", seed: 1, dt: 1 / 60, targetSteps: 220, params: { cd: 1.2 }, isReference: false },
  ],
  camera: { id: "side", label: "Drop Shaft", projection: "perspective", position: [0, 35, 35], target: [0, 28, 0], fov: 45 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "3D Aerodynamics Research", href: "research/?article=3d-buoyancy-and-aerodynamics" }],
  relatedTests: ["cpp/tests/phase_d_fluids_fidelity_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    const cd = Number(params.cd ?? 0.47);
    const rho = 1.225;
    const r = 0.5;
    const area = Math.PI * r * r;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setAir({ density: rho, velocity: { x: 0, y: 0, z: 0 } });

    world.createBody({ id: 10, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.SPHERE, x: -1.5, y: 60, z: 0, radius: r, mass: 2.0, canSleep: false, aerodynamics: { cd, referenceArea: area } });
    ctx.registerVisual({ bodyId: 10, shape: "sphere", radius: r, colorHex: 0x34d399 });

    world.createBody({ id: 11, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.SPHERE, x: 1.5, y: 60, z: 0, radius: r, mass: 2.0, canSleep: false });
    ctx.registerVisual({ bodyId: 11, shape: "sphere", radius: r, colorHex: 0xf43f5e });

    const vt = Math.sqrt((2 * 2.0 * 9.81) / (rho * cd * area));
    ctx.setMeta("vt", vt);
  },
  measure(ctx) {
    const dragBall = ctx.world.getBodyById(10);
    const vacBall = ctx.world.getBodyById(11);
    const vt = ctx.getMeta<number>("vt") || 1;
    const speed = Math.abs(dragBall?.vy ?? 0);
    return {
      dragSpeedMps: speed,
      vacuumSpeedMps: Math.abs(vacBall?.vy ?? 0),
      analyticalVtMps: vt,
      terminalErrorPct: (Math.abs(speed - vt) / vt) * 100,
    };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 180) {
      invs.push({
        id: "drag-slower-than-vacuum",
        label: "Aerodynamic drag sphere falls strictly slower than vacuum sphere",
        passed: (m.dragSpeedMps ?? 999) < (m.vacuumSpeedMps ?? 0) * 0.75,
        step,
        observed: m.dragSpeedMps ?? 999,
        expected: `< ${((m.vacuumSpeedMps ?? 0) * 0.75).toFixed(1)} m/s`,
        unit: "m/s",
      });
    }
    return invs;
  },
};

export const parachuteCanopyDescentScenario: ScenarioDefinition = {
  id: "parachute-canopy-descent",
  revision: 1,
  title: "Parachute Canopy & Payload Descent",
  summary:
    "Heavy payload suspended below a high-area DragSurface3D canopy slowing descent and self-aligning vertically.",
  category: "aerodynamics",
  tags: ["aerodynamics", "parachute", "drag-surfaces", "distance-joint"],
  learningObjective:
    "Demonstrate high-area DragSurface3D deceleration stabilizing a suspended cargo payload.",
  requiredCapabilities: ["rigid-body-3d", "aerodynamics", "joints-distance"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "canopyArea", label: "Canopy drag area", type: "number", unit: "m²", default: 10.0, min: 2, max: 20, step: 2 },
  ],
  presets: [
    { id: "reference", label: "Reference (10 m² Canopy)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { canopyArea: 10.0 }, isReference: true },
    { id: "small-drogue", label: "Small Drogue (3 m²)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { canopyArea: 3.0 }, isReference: false },
  ],
  camera: { id: "side", label: "Side", projection: "perspective", position: [0, 14, 18], target: [0, 11, 0], fov: 45 },
  defaultOverlays: { collisionShapes: true, aerodynamics: true, jointAnchors: true },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Aerodynamics & Drag Panels", href: "docs/?doc=fluids" }],
  relatedTests: ["cpp/tests/phase_d_fluids_fidelity_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    const area = Number(params.canopyArea ?? 10.0);
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setAir({ density: 1.225, velocity: { x: 0.8, y: 0, z: 0 } });

    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE, nx: 0, ny: 1, nz: 0 });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x334155 });

    const canopy = world.createBody({ id: 10, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.BOX, x: 0, y: 20, z: 0, width: 3.2, height: 0.2, depth: 3.2, mass: 1.0, canSleep: false, angularDamping: 0.8, aerodynamics: { cd: 1.4, referenceArea: area } });
    canopy.setDragSurfaces(1.4, [
      { localCenter: { x: 0, y: 0, z: 0 }, localNormal: { x: 0, y: -1, z: 0 }, area },
    ]);
    ctx.registerVisual({ bodyId: 10, shape: "box", size: [3.2, 0.2, 3.2], colorHex: 0xf59e0b });

    const crate = world.createBody({ id: 11, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.BOX, x: 0, y: 17, z: 0, width: 0.8, height: 0.8, depth: 0.8, mass: 8.0, canSleep: false, aerodynamics: { cd: 0.8, referenceArea: 0.6 } });
    ctx.registerVisual({ bodyId: 11, shape: "box", size: [0.8, 0.8, 0.8], colorHex: 0x38bdf8 });

    world.createDistanceJoint(canopy, crate, { anchorA: { x: 0, y: -0.1, z: 0 }, anchorB: { x: 0, y: 0.4, z: 0 }, length: 2.5 });
  },
  measure(ctx) {
    const crate = ctx.world.getBodyById(11);
    return { descentSpeedMps: Math.abs(crate?.vy ?? 0), payloadY: crate?.y ?? 0 };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 120) {
      invs.push({
        id: "parachute-braked",
        label: "Parachute caps payload descent speed below 8.5 m/s",
        passed: (m.descentSpeedMps ?? 99) < 8.5,
        step,
        observed: m.descentSpeedMps ?? 99,
        expected: "< 8.5 m/s",
        unit: "m/s",
      });
    }
    return invs;
  },
};

export const weathervaneTailAlignmentScenario: ScenarioDefinition = {
  id: "weathervane-tail-alignment",
  revision: 1,
  title: "Weathervane Tail Fin Alignment",
  summary:
    "Pivoted boom with an aft DragSurface3D tail fin released crosswind (90°), self-aligning smoothly into the incoming wind vector.",
  category: "aerodynamics",
  tags: ["aerodynamics", "weathervane", "torque", "drag-surfaces", "hinge-joint"],
  learningObjective:
    "Verify off-center DragSurface3D torque produces restoring weathercock yaw stability.",
  requiredCapabilities: ["rigid-body-3d", "aerodynamics", "joints-hinge"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "windSpeed", label: "Crosswind speed", type: "number", unit: "m/s", default: 14.0, min: 4, max: 28, step: 2 },
  ],
  presets: [
    { id: "reference", label: "Reference (14 m/s Wind)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { windSpeed: 14.0 }, isReference: true },
    { id: "strong-gale", label: "Strong Wind (24 m/s)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { windSpeed: 24.0 }, isReference: false },
  ],
  camera: { id: "top", label: "3/4 Top", projection: "perspective", position: [0, 7, 7], target: [0, 2, 0], fov: 44 },
  defaultOverlays: { collisionShapes: true, aerodynamics: true, bodyAxes: true },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Aerodynamics & Drag Panels", href: "docs/?doc=fluids" }],
  relatedTests: ["cpp/tests/phase_d_fluids_fidelity_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, 0, 0);
    world.setAir({ density: 1.225, velocity: { x: Number(params.windSpeed ?? 14), y: 0, z: 0 } });

    const mast = world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.CYLINDER, x: 0, y: 1, z: 0, radius: 0.15, halfHeight: 1.0 });
    ctx.registerVisual({ bodyId: 1, shape: "cylinder", radius: 0.15, halfHeight: 1.0, colorHex: 0x64748b });

    // Start crosswind (aligned along Z)
    const q0 = quatFromAxisAngle(0, 1, 0, Math.PI / 2);
    const vane = world.createBody({
      id: 10,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      shape: SHAPES.BOX,
      x: 0,
      y: 2.2,
      z: 0,
      qx: q0[0],
      qy: q0[1],
      qz: q0[2],
      qw: q0[3],
      width: 2.6,
      height: 0.25,
      depth: 0.12,
      mass: 2.0,
      angularDamping: 0.45,
      canSleep: false,
      aerodynamics: { cd: 0.1, referenceArea: 0.1 },
    });
    // Tail fin at local +X = +1.3 m with normal along ±Z
    vane.setDragSurfaces(1.2, [
      { localCenter: { x: 1.3, y: 0, z: 0 }, localNormal: { x: 0, y: 0, z: 1 }, area: 1.2 },
      { localCenter: { x: 1.3, y: 0, z: 0 }, localNormal: { x: 0, y: 0, z: -1 }, area: 1.2 },
    ]);
    ctx.registerVisual({ bodyId: 10, shape: "box", size: [2.6, 0.25, 0.12], colorHex: 0xf59e0b });

    world.createHingeJoint(mast, vane, { worldAnchor: { x: 0, y: 2.2, z: 0 }, worldAxis: { x: 0, y: 1, z: 0 } });
  },
  measure(ctx) {
    const v = ctx.world.getBodyById(10);
    if (!v) return { windAlignmentDot: 0 };
    // Local +X axis dot world +X wind direction: 1 - 2*(qy^2 + qz^2)
    const alignDot = 1 - 2 * (v.qy * v.qy + v.qz * v.qz);
    return { windAlignmentDot: alignDot };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 120) {
      invs.push({
        id: "vane-aligned",
        label: "Weathervane tail aligns downwind (dot > 0.85)",
        passed: (m.windAlignmentDot ?? 0) > 0.85,
        step,
        observed: m.windAlignmentDot ?? 0,
        expected: "> 0.85",
      });
    }
    return invs;
  },
};

export const autorotatingMapleSeedScenario: ScenarioDefinition = {
  id: "autorotating-maple-seed",
  revision: 1,
  title: "Autorotating Samara Maple Seed Rotor",
  summary:
    "Asymmetric pitched blade with dual offset LiftingSurface3D wings developing self-sustaining autorotation during descent.",
  category: "aerodynamics",
  tags: ["aerodynamics", "autorotation", "lifting-surface", "rotor"],
  learningObjective:
    "Verify asymmetric aerodynamic lift torque induces continuous autorotation and slows vertical descent.",
  requiredCapabilities: ["rigid-body-3d", "aerodynamics"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "airDensity", label: "Air density ρ", type: "number", unit: "kg/m³", default: 1.225, min: 0.4, max: 2.0, step: 0.2 },
  ],
  presets: [
    { id: "reference", label: "Reference (Sea-Level Air)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { airDensity: 1.225 }, isReference: true },
    { id: "dense-air", label: "Dense Atmosphere (1.8)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { airDensity: 1.8 }, isReference: false },
  ],
  camera: { id: "side", label: "Side", projection: "perspective", position: [0, 12, 16], target: [0, 10, 0], fov: 44 },
  defaultOverlays: { collisionShapes: true, aerodynamics: true },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Aerodynamics Research", href: "research/?article=3d-buoyancy-and-aerodynamics" }],
  relatedTests: ["cpp/tests/phase_d_fluids_fidelity_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setAir({ density: Number(params.airDensity ?? 1.225), velocity: { x: 0, y: 0, z: 0 } });

    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE, nx: 0, ny: 1, nz: 0 });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x334155 });

    const blade = world.createBody({
      id: 10,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      shape: SHAPES.BOX,
      x: 0,
      y: 18,
      z: 0,
      wy: 1.5,
      width: 2.8,
      height: 0.1,
      depth: 0.45,
      mass: 0.9,
      canSleep: false,
      aerodynamics: { cd: 0.3, referenceArea: 0.4 },
    });
    const polar = [
      { alpha: -0.5, cl: -0.9, cd: 0.25 },
      { alpha: 0.0, cl: 0.0, cd: 0.04 },
      { alpha: 0.35, cl: 1.15, cd: 0.18 },
      { alpha: 0.9, cl: 0.8, cd: 0.75 },
    ];
    // Oppositely pitched rotor blades generating yaw torque from vertical inflow
    blade.setLiftingSurfaces([
      { localCenter: { x: 0.9, y: 0, z: 0 }, localChordAxis: { x: 0, y: 0.22, z: 0.97 }, localNormalAxis: { x: 0, y: 0.97, z: -0.22 }, area: 0.75, polar },
      { localCenter: { x: -0.9, y: 0, z: 0 }, localChordAxis: { x: 0, y: 0.22, z: -0.97 }, localNormalAxis: { x: 0, y: 0.97, z: 0.22 }, area: 0.75, polar },
    ]);
    ctx.registerVisual({ bodyId: 10, shape: "box", size: [2.8, 0.1, 0.45], colorHex: 0x34d399 });
  },
  measure(ctx) {
    const b = ctx.world.getBodyById(10);
    return { spinRateRad: Math.abs(b?.wy ?? 0), descentSpeedMps: Math.abs(b?.vy ?? 0) };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 90) {
      invs.push({
        id: "autorotation-active",
        label: "Maple seed maintains active spin (> 2.0 rad/s)",
        passed: (m.spinRateRad ?? 0) > 2.0,
        step,
        observed: m.spinRateRad ?? 0,
        expected: "> 2.0 rad/s",
        unit: "rad/s",
      });
    }
    return invs;
  },
};

export const airgridThermalUpdraftScenario: ScenarioDefinition = {
  id: "airgrid-thermal-updraft",
  revision: 1,
  title: "AirGrid3D Thermal Updraft Chimney",
  summary:
    "3×3×3 AirGrid3D featuring a central upward thermal plume that lifts lightweight gliders/spheres inside the core while outer spheres fall freely.",
  category: "aerodynamics",
  tags: ["aerodynamics", "air-grid", "thermal", "updraft", "fluids"],
  learningObjective:
    "Verify spatially localized vertical velocity cells inside a 3D AirGrid3D volume.",
  requiredCapabilities: ["rigid-body-3d", "aerodynamics"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "updraftSpeed", label: "Core updraft speed", type: "number", unit: "m/s", default: 16.0, min: 4, max: 28, step: 2 },
  ],
  presets: [
    { id: "reference", label: "Reference (16 m/s Updraft)", seed: 1, dt: 1 / 60, targetSteps: 160, params: { updraftSpeed: 16.0 }, isReference: true },
    { id: "strong-thermal", label: "Strong Thermal (24 m/s)", seed: 1, dt: 1 / 60, targetSteps: 160, params: { updraftSpeed: 24.0 }, isReference: false },
  ],
  camera: { id: "front", label: "Front", projection: "perspective", position: [0, 7, 16], target: [0, 5, 0], fov: 44 },
  defaultOverlays: { collisionShapes: true, aerodynamics: true },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "3D Atmosphere & AirGrid3D", href: "docs/?doc=fluids" }],
  relatedTests: ["cpp/tests/phase_d_fluids_fidelity_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    const vyUp = Number(params.updraftSpeed ?? 16.0);
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    const nx = 3;
    const ny = 3;
    const nz = 3;
    const samples = new Float32Array(nx * ny * nz * 4);
    for (let iz = 0; iz < nz; iz++) {
      for (let iy = 0; iy < ny; iy++) {
        for (let ix = 0; ix < nx; ix++) {
          const base = (iz * ny * nx + iy * nx + ix) * 4;
          const isCore = ix === 1 && iz === 1;
          samples[base + 0] = 0;
          samples[base + 1] = isCore ? vyUp : 0;
          samples[base + 2] = 0;
          samples[base + 3] = 1.225;
        }
      }
    }
    world.setAirGrid({ nx, ny, nz, origin: { x: -6, y: 0, z: -6 }, spacing: 6.0, samples });

    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE, nx: 0, ny: 1, nz: 0 });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x334155 });

    // Core sphere inside thermal column (x=0, z=0)
    world.createBody({ id: 10, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.SPHERE, x: 0, y: 4.0, z: 0, radius: 0.65, mass: 0.6, canSleep: false, aerodynamics: { cd: 1.1, referenceArea: 1.3 } });
    ctx.registerVisual({ bodyId: 10, shape: "sphere", radius: 0.65, colorHex: 0x34d399 });

    // Outside sphere in still air (x=5.5, z=5.5)
    world.createBody({ id: 11, type: BODY_TYPES.DYNAMIC_OBJECT, shape: SHAPES.SPHERE, x: 5.5, y: 4.0, z: 5.5, radius: 0.65, mass: 0.6, canSleep: false, aerodynamics: { cd: 1.1, referenceArea: 1.3 } });
    ctx.registerVisual({ bodyId: 11, shape: "sphere", radius: 0.65, colorHex: 0xf43f5e });
  },
  measure(ctx) {
    return {
      coreSphereY: ctx.world.getBodyById(10)?.y ?? 0,
      outerSphereY: ctx.world.getBodyById(11)?.y ?? 0,
    };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 90) {
      invs.push({
        id: "thermal-lift-separation",
        label: "Core thermal sphere rises well above outer still-air sphere",
        passed: (m.coreSphereY ?? 0) > (m.outerSphereY ?? 0) + 3.0,
        step,
        observed: (m.coreSphereY ?? 0) - (m.outerSphereY ?? 0),
        expected: "> 3.0 m",
        unit: "m",
      });
    }
    return invs;
  },
};

export const AERODYNAMICS_EXTRA_SCENARIOS: ScenarioDefinition[] = [
  terminalVelocityDragDropScenario,
  parachuteCanopyDescentScenario,
  weathervaneTailAlignmentScenario,
  autorotatingMapleSeedScenario,
  airgridThermalUpdraftScenario,
];
