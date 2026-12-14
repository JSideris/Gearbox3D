import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite } from "../metrics.js";
import type { ScenarioDefinition } from "../types.js";

const SOURCE = "site/src/scenarios/catalogue/buoyancy-extra.ts";

export const archimedesDensityLadderScenario: ScenarioDefinition = {
  id: "archimedes-density-ladder",
  revision: 1,
  title: "Archimedes Density Ladder (250 to 1,500 kg/m³)",
  summary:
    "Five 1 m cubes spanning densities from 250 to 1,500 kg/m³ in 1,000 kg/m³ water demonstrating exact submerged-fraction equilibrium and sinking transition.",
  category: "buoyancy",
  tags: ["buoyancy", "archimedes", "density", "fluids"],
  learningObjective:
    "Verify submerged draft fraction equals ρ_body / ρ_water for floating bodies and sinking occurs when ρ_body > ρ_water.",
  requiredCapabilities: ["rigid-body-3d", "buoyancy"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "waterDensity", label: "Fluid density ρ", type: "number", unit: "kg/m³", default: 1000, min: 700, max: 1400, step: 50 },
  ],
  presets: [
    { id: "reference", label: "Reference (Fresh Water 1000)", seed: 1, dt: 1 / 60, targetSteps: 220, params: { waterDensity: 1000 }, isReference: true },
    { id: "dense-brine", label: "Dense Brine (1300 kg/m³)", seed: 1, dt: 1 / 60, targetSteps: 220, params: { waterDensity: 1300 }, isReference: false },
  ],
  camera: { id: "side", label: "Waterline Side", projection: "perspective", position: [0, 3.8, 11.5], target: [0, 2.2, 0], fov: 44 },
  defaultOverlays: { collisionShapes: true, waterPlane: true, submergedVolumes: true },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "3D Buoyancy & Hydrodynamics", href: "research/?article=3d-buoyancy-and-aerodynamics" }],
  relatedTests: ["cpp/tests/phase_d_fluids_fidelity_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    const rho = Number(params.waterDensity ?? 1000);
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setWater({ surfacePoint: { x: 0, y: 3.0, z: 0 }, density: rho, drag: true });

    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE, nx: 0, ny: 1, nz: 0 });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x1e293b });

    const densities = [250, 500, 750, 950, 1500];
    const colors = [0x34d399, 0x38bdf8, 0x818cf8, 0xf59e0b, 0xf43f5e];
    for (let i = 0; i < densities.length; i++) {
      const id = 10 + i;
      world.createBody({
        id,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        shape: SHAPES.BOX,
        x: (i - 2) * 1.8,
        y: 3.3,
        z: 0,
        width: 1,
        height: 1,
        depth: 1,
        density: densities[i],
        canSleep: false,
        buoyancy: { linearDrag: 2.5, angularDrag: 1.5 },
      });
      ctx.registerVisual({ bodyId: id, shape: "box", size: [1, 1, 1], colorHex: colors[i] });
    }
  },
  measure(ctx) {
    return {
      y250: ctx.world.getBodyById(10)?.y ?? 0,
      y500: ctx.world.getBodyById(11)?.y ?? 0,
      y750: ctx.world.getBodyById(12)?.y ?? 0,
      y1500: ctx.world.getBodyById(14)?.y ?? 0,
    };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 160) {
      invs.push({
        id: "density-draft-ordering",
        label: "Lighter cubes float higher than heavier cubes and 1500 kg/m³ sinks",
        passed: (m.y250 ?? 0) > (m.y500 ?? 0) && (m.y500 ?? 0) > (m.y750 ?? 0) && (m.y1500 ?? 99) < 1.5,
        step,
        observed: m.y500 ?? 0,
        expected: "y250 > y500 > y750 and y1500 < 1.5",
        unit: "m",
      });
    }
    return invs;
  },
};

export const slopedWaterPlaneSpillwayScenario: ScenarioDefinition = {
  id: "sloped-water-plane-spillway",
  revision: 1,
  title: "Flowing Current Spillway & Drift Buoys",
  summary:
    "Floating spheres and cylinders carried downstream by a uniform water current velocity field with hydrodynamic drag.",
  category: "buoyancy",
  tags: ["buoyancy", "current", "hydrodynamic-drag", "fluids"],
  learningObjective:
    "Observe hydrodynamic drag accelerating floating bodies up to match water current velocity.",
  requiredCapabilities: ["rigid-body-3d", "buoyancy"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "currentVx", label: "Water current speed", type: "number", unit: "m/s", default: 3.5, min: 0, max: 8, step: 0.5 },
  ],
  presets: [
    { id: "reference", label: "Reference (3.5 m/s Current)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { currentVx: 3.5 }, isReference: true },
    { id: "rapid-spillway", label: "Rapid Current (7.0 m/s)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { currentVx: 7.0 }, isReference: false },
  ],
  camera: { id: "overview", label: "Overview", projection: "perspective", position: [2, 5.5, 11], target: [2, 2.5, 0], fov: 44 },
  defaultOverlays: { collisionShapes: true, waterPlane: true },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Fluid Dynamics", href: "docs/?doc=fluids" }],
  relatedTests: ["cpp/tests/phase_d_fluids_fidelity_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    const vx = Number(params.currentVx ?? 3.5);
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setWater({ surfacePoint: { x: 0, y: 2.5, z: 0 }, density: 1000, drag: true, velocity: { x: vx, y: 0, z: 0 } });

    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE, nx: 0, ny: 1, nz: 0 });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x1e293b });

    for (let i = 0; i < 4; i++) {
      const id = 10 + i;
      world.createBody({
        id,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        shape: i % 2 === 0 ? SHAPES.SPHERE : SHAPES.CYLINDER,
        x: -3.5,
        y: 2.6,
        z: (i - 1.5) * 1.8,
        radius: 0.45,
        halfHeight: 0.55,
        density: 450,
        canSleep: false,
        buoyancy: { linearDrag: 2.5, angularDrag: 1.5 },
      });
      ctx.registerVisual({ bodyId: id, shape: i % 2 === 0 ? "sphere" : "cylinder", radius: 0.45, halfHeight: 0.55, colorHex: 0x38bdf8 });
    }
    ctx.setMeta("vx", vx);
  },
  measure(ctx) {
    let meanX = 0;
    let meanVx = 0;
    for (let i = 0; i < 4; i++) {
      const b = ctx.world.getBodyById(10 + i);
      if (b) {
        meanX += b.x;
        meanVx += b.vx;
      }
    }
    return { meanDriftX: meanX / 4, meanBuoyVx: meanVx / 4 };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 120 && (ctx.getMeta<number>("vx") ?? 3.5) > 1.0) {
      invs.push({
        id: "current-transport",
        label: "Buoys drift downstream along +X",
        passed: (m.meanDriftX ?? -99) > -1.5 && (m.meanBuoyVx ?? 0) > 0.5,
        step,
        observed: m.meanDriftX ?? -99,
        expected: "> -1.5 m",
        unit: "m",
      });
    }
    return invs;
  },
};

export const catamaranTwinHullStabilityScenario: ScenarioDefinition = {
  id: "catamaran-twin-hull-stability",
  revision: 1,
  title: "Twin-Hull Catamaran Roll Righting Stability",
  summary:
    "Compound twin-pontoon catamaran released with a 20° initial roll heel demonstrating strong metacentric righting torque from separated buoyancy hulls.",
  category: "buoyancy",
  tags: ["buoyancy", "catamaran", "compound", "righting-torque", "fluids"],
  learningObjective:
    "Observe center-of-buoyancy lateral shift producing strong restoring roll torque on a wide twin-hull vessel.",
  requiredCapabilities: ["rigid-body-3d", "buoyancy"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "hullSpacing", label: "Pontoon half-spacing", type: "number", unit: "m", default: 1.5, min: 0.6, max: 2.4, step: 0.3 },
  ],
  presets: [
    { id: "reference", label: "Reference (Wide Twin Hull)", seed: 1, dt: 1 / 60, targetSteps: 220, params: { hullSpacing: 1.5 }, isReference: true },
    { id: "narrow-hull", label: "Narrow Twin Hull (0.75 m)", seed: 1, dt: 1 / 60, targetSteps: 220, params: { hullSpacing: 0.75 }, isReference: false },
  ],
  camera: { id: "bow", label: "Bow 3/4", projection: "perspective", position: [6.5, 4.8, 7.5], target: [0, 2.5, 0], fov: 44 },
  defaultOverlays: { collisionShapes: true, waterPlane: true, submergedVolumes: true },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "3D Buoyancy Research", href: "research/?article=3d-buoyancy-and-aerodynamics" }],
  relatedTests: ["cpp/tests/phase_d_fluids_fidelity_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    const span = Number(params.hullSpacing ?? 1.5);
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setWater({ surfacePoint: { x: 0, y: 2.5, z: 0 }, density: 1000, drag: true });

    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE, nx: 0, ny: 1, nz: 0 });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x1e293b });

    const heel = (20 * Math.PI) / 180;
    world.createBody({
      id: 10,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: 0,
      y: 2.6,
      z: 0,
      qx: Math.sin(heel * 0.5),
      qy: 0,
      qz: 0,
      qw: Math.cos(heel * 0.5),
      canSleep: false,
      buoyancy: { linearDrag: 2.5, angularDrag: 2.2 },
      fixtures: [
        { shape: SHAPES.BOX, localX: 0, localY: -0.25, localZ: -span, width: 4.2, height: 0.65, depth: 0.6, density: 360 },
        { shape: SHAPES.BOX, localX: 0, localY: -0.25, localZ: span, width: 4.2, height: 0.65, depth: 0.6, density: 360 },
        { shape: SHAPES.BOX, localX: 0, localY: 0.3, localZ: 0, width: 3.2, height: 0.2, depth: span * 2 + 0.4, density: 200 },
      ],
    });
    ctx.registerVisual({ bodyId: 10, shape: "compound", colorHex: 0x38bdf8 });
  },
  measure(ctx) {
    const b = ctx.world.getBodyById(10);
    if (!b) return { catamaranY: 0, uprightnessDot: 0 };
    // Local +Y vector's Y component (1.0 = upright)
    const upY = 1 - 2 * (b.qx * b.qx + b.qz * b.qz);
    return { catamaranY: b.y, uprightnessDot: upY };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 160) {
      invs.push({
        id: "catamaran-righted",
        label: "Catamaran rights itself upright (dot > 0.96)",
        passed: (m.uprightnessDot ?? 0) > 0.96,
        step,
        observed: m.uprightnessDot ?? 0,
        expected: "> 0.96",
      });
    }
    return invs;
  },
};

export const submergedBuoyancyTetherScenario: ScenarioDefinition = {
  id: "submerged-buoyancy-tether",
  revision: 1,
  title: "Submerged Tension-Leg Buoy & Anchor Tether",
  summary:
    "Positive-buoyancy deep-sea float held submerged beneath the waterline by a DistanceJoint seafloor tether under steady cross-current.",
  category: "buoyancy",
  tags: ["buoyancy", "tether", "distance-joint", "current"],
  learningObjective:
    "Combine net upward buoyancy thrust with bilateral DistanceJoint cable tension and hydrodynamic drag.",
  requiredCapabilities: ["rigid-body-3d", "buoyancy", "joints-distance"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "tetherLength", label: "Tether cable length", type: "number", unit: "m", default: 2.5, min: 1.0, max: 4.0, step: 0.5 },
  ],
  presets: [
    { id: "reference", label: "Reference (2.5 m Submerged Tether)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { tetherLength: 2.5 }, isReference: true },
    { id: "short-tether", label: "Deep Tether (1.5 m)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { tetherLength: 1.5 }, isReference: false },
  ],
  camera: { id: "side", label: "Side", projection: "perspective", position: [0, 3.5, 9], target: [0.5, 2.5, 0], fov: 44 },
  defaultOverlays: { collisionShapes: true, waterPlane: true, jointAnchors: true },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Fluid Dynamics & Joints", href: "docs/?doc=fluids" }],
  relatedTests: ["cpp/tests/phase_d_fluids_fidelity_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    const len = Number(params.tetherLength ?? 2.5);
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setWater({ surfacePoint: { x: 0, y: 4.8, z: 0 }, density: 1000, drag: true, velocity: { x: 1.5, y: 0, z: 0 } });

    const anchor = world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.BOX, x: 0, y: 0.25, z: 0, width: 1.2, height: 0.5, depth: 1.2 });
    ctx.registerVisual({ bodyId: 1, shape: "box", size: [1.2, 0.5, 1.2], colorHex: 0x475569 });

    const buoy = world.createBody({
      id: 10,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      shape: SHAPES.SPHERE,
      x: 0,
      y: 0.5 + len,
      z: 0,
      radius: 0.65,
      density: 220,
      canSleep: false,
      buoyancy: { linearDrag: 2.2, angularDrag: 1.2 },
    });
    ctx.registerVisual({ bodyId: 10, shape: "sphere", radius: 0.65, colorHex: 0xf59e0b });

    world.createDistanceJoint(anchor, buoy, {
      anchorA: { x: 0, y: 0.25, z: 0 },
      anchorB: { x: 0, y: 0, z: 0 },
      length: len,
    });
    ctx.setMeta("len", len);
  },
  measure(ctx) {
    const buoy = ctx.world.getBodyById(10);
    const len = ctx.getMeta<number>("len") ?? 2.5;
    const dist = buoy ? Math.hypot(buoy.x, buoy.y - 0.5, buoy.z) : 0;
    return { buoyY: buoy?.y ?? 0, tetherDistErrorM: Math.abs(dist - len) };
  },
  checkInvariants(ctx, step, m) {
    return [
      checkAllBodiesFinite(ctx.world, step),
      {
        id: "tether-taut-bounded",
        label: "Buoy held taut by seafloor tether (< 0.15 m error)",
        passed: (m.tetherDistErrorM ?? 99) < 0.15 && (m.buoyY ?? 0) > 1.2,
        step,
        observed: m.tetherDistErrorM ?? 99,
        expected: "< 0.15 m",
        unit: "m",
      },
    ];
  },
};

export const BUOYANCY_EXTRA_SCENARIOS: ScenarioDefinition[] = [
  archimedesDensityLadderScenario,
  slopedWaterPlaneSpillwayScenario,
  catamaranTwinHullStabilityScenario,
  submergedBuoyancyTetherScenario,
];
