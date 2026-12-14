import { BODY_TYPES, SHAPES } from "../../../typescript/src/constants.js";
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

const DEFAULT_PARAMS = {
  ballastY: -0.95,
  ballastX: 0.0,
  ballastDensity: 6500,
  initialTiltDeg: 60,
  waterDensity: 1000,
  waterSurfaceY: 2.4,
  linearDrag: 2.8,
  angularDrag: 3.5,
  layout: "hull",
} as const;

export const floatingHullScenario: ScenarioDefinition = {
  id: "floating-hull",
  revision: 1,
  title: "Floating Hull",
  summary:
    "Archimedes buoyancy, displaced center-of-buoyancy righting torque, and hydrodynamic drag: a tilted convex-hull boat with a dense ballast keel self-rights in water.",
  category: "buoyancy",
  tags: ["buoyancy", "fluid", "convex-hull", "compound", "canonical"],
  learningObjective:
    "Observe displaced volume, center-of-buoyancy vs. center-of-mass righting torque, and self-righting stability in 3D buoyancy.",
  requiredCapabilities: ["rigid-body-3d", "shape-convex-hull", "buoyancy"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "ballastY",
      label: "Ballast keel Y offset",
      type: "number",
      unit: "m",
      default: DEFAULT_PARAMS.ballastY,
      min: -1.5,
      max: 0.2,
      step: 0.05,
    },
    {
      key: "ballastX",
      label: "Ballast keel X offset",
      type: "number",
      unit: "m",
      default: DEFAULT_PARAMS.ballastX,
      min: -0.6,
      max: 0.6,
      step: 0.05,
    },
    {
      key: "ballastDensity",
      label: "Ballast density",
      type: "number",
      unit: "kg/m^3",
      default: DEFAULT_PARAMS.ballastDensity,
      min: 500,
      max: 12000,
      step: 250,
    },
    {
      key: "initialTiltDeg",
      label: "Initial heel tilt",
      type: "number",
      unit: "deg",
      default: DEFAULT_PARAMS.initialTiltDeg,
      min: 0,
      max: 150,
      step: 5,
    },
    {
      key: "waterDensity",
      label: "Water density",
      type: "number",
      unit: "kg/m^3",
      default: DEFAULT_PARAMS.waterDensity,
      min: 500,
      max: 2000,
      step: 50,
    },
    {
      key: "waterSurfaceY",
      label: "Water surface Y",
      type: "number",
      unit: "m",
      default: DEFAULT_PARAMS.waterSurfaceY,
      min: 1.0,
      max: 5.0,
      step: 0.1,
    },
    {
      key: "linearDrag",
      label: "Linear hydro drag",
      type: "number",
      default: DEFAULT_PARAMS.linearDrag,
      min: 0,
      max: 8,
      step: 0.2,
    },
    {
      key: "angularDrag",
      label: "Angular hydro drag",
      type: "number",
      default: DEFAULT_PARAMS.angularDrag,
      min: 0,
      max: 8,
      step: 0.2,
    },
    {
      key: "layout",
      label: "Layout",
      type: "enum",
      default: DEFAULT_PARAMS.layout,
      options: [
        { value: "hull", label: "Self-Righting Ballasted Hull" },
        { value: "mixed", label: "Showcase Mixed Shapes + Boat" },
      ],
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (Ballasted Self-Righting Hull)",
      description:
        "Convex-hull octahedron + deep ballast keel tilted 60° that self-rights under Archimedes torque.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 300,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "high-ballast",
      label: "High Ballast (Reduced Righting Arm)",
      description:
        "Raises ballast keel to y = -0.2 m, reducing metacentric restoring torque.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 300,
      params: { ...DEFAULT_PARAMS, ballastY: -0.2 },
      isReference: false,
    },
    {
      id: "mixed-shapes",
      label: "Mixed Shapes (Showcase Buoyancy)",
      description:
        "Migrated buoyancy showcase with floating box, sphere, capsule, and self-righting hull.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 300,
      params: { ...DEFAULT_PARAMS, layout: "mixed" },
      isReference: false,
    },
  ],

  camera: {
    id: "waterline",
    label: "Waterline 3/4",
    projection: "perspective",
    position: [0, 5.4, 11.8],
    target: [0, 2.3, 0],
    fov: 45,
  },
  cameraPresets: [
    {
      id: "waterline",
      label: "Waterline 3/4",
      projection: "perspective",
      position: [0, 5.4, 11.8],
      target: [0, 2.3, 0],
      fov: 45,
    },
    {
      id: "side-close",
      label: "Hull Close-Up",
      projection: "perspective",
      position: [4.5, 3.8, 5.5],
      target: [0, 2.2, 0],
      fov: 42,
    },
  ],
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: true,
    jointAnchors: false,
    sleepingState: false,
    waterPlane: true,
  },
  sourceFiles: ["site/src/scenarios/floating-hull.ts"],
  docLinks: [{ label: "Fluid Dynamics & Buoyancy", href: "docs/?doc=fluids" }],
  relatedTests: ["site/tests/phase2-headless.test.mjs"],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const ballastY = Number(params.ballastY ?? -0.95);
    const ballastX = Number(params.ballastX ?? 0.0);
    const ballastDensity = Number(params.ballastDensity ?? 6500);
    const initialTiltDeg = Number(params.initialTiltDeg ?? 60);
    const waterDensity = Number(params.waterDensity ?? 1000);
    const waterSurfaceY = Number(params.waterSurfaceY ?? 2.4);
    const linearDrag = Number(params.linearDrag ?? 2.8);
    const angularDrag = Number(params.angularDrag ?? 3.5);
    const layout = String(params.layout ?? "hull");

    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    // Basin floor plane (id: 1)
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

    world.setWater({
      surfacePoint: { x: 0, y: waterSurfaceY, z: 0 },
      normal: { x: 0, y: 1, z: 0 },
      density: waterDensity,
      drag: true,
    });

    if (layout === "mixed") {
      const box = world.createBody({
        id: 10,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        x: -4.0,
        y: waterSurfaceY + 1.4,
        z: 0,
        shape: SHAPES.BOX,
        width: 1.1,
        height: 1.1,
        depth: 1.1,
        density: 450,
        canSleep: false,
      });
      box.setBuoyancy({ linearDrag: 2.2, angularDrag: 2.5 });
      ctx.registerVisual({
        bodyId: 10,
        shape: "box",
        size: [1.1, 1.1, 1.1],
        colorIndex: 0,
      });

      const sph = world.createBody({
        id: 11,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        x: -1.4,
        y: waterSurfaceY + 1.7,
        z: 0,
        shape: SHAPES.SPHERE,
        radius: 0.65,
        density: 550,
        canSleep: false,
      });
      sph.setBuoyancy({ linearDrag: 2.0, angularDrag: 2.0 });
      ctx.registerVisual({
        bodyId: 11,
        shape: "sphere",
        radius: 0.65,
        colorIndex: 1,
      });

      const [cqx, cqy, cqz, cqw] = quatFromAxisAngle(0, 0, 1, 0.8);
      const cap = world.createBody({
        id: 12,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        x: 1.4,
        y: waterSurfaceY + 1.2,
        z: 0,
        qx: cqx,
        qy: cqy,
        qz: cqz,
        qw: cqw,
        shape: SHAPES.CAPSULE,
        radius: 0.4,
        halfHeight: 0.75,
        density: 500,
        canSleep: false,
      });
      cap.setBuoyancy({ linearDrag: 2.2, angularDrag: 2.5 });
      ctx.registerVisual({
        bodyId: 12,
        shape: "capsule",
        radius: 0.4,
        halfHeight: 0.75,
        colorIndex: 2,
      });
    }

    const hullScale = 0.9;
    const hullDensity = 280;
    const hullVol = (4 / 3) * hullScale * hullScale * hullScale;
    const hullMass = hullVol * hullDensity;
    const keelSize = 0.35;
    const keelVol = keelSize * keelSize * keelSize;
    const keelMass = keelVol * ballastDensity;
    const totalMass = hullMass + keelMass;
    // Place body origin at the true composite center of mass so Archimedes
    // buoyancy on the upper hull creates a physical righting arm above COM.
    const comX = (keelMass * ballastX) / totalMass;
    const comY = (keelMass * ballastY) / totalMass;

    const hullH = world.createConvexHullShape(
      createOctahedronVertices(hullScale),
    );
    const tiltRad = (initialTiltDeg * Math.PI) / 180;
    const [bqx, bqy, bqz, bqw] = quatFromAxisAngle(0, 0, 1, tiltRad);
    const boat = world.createBody({
      id: 13,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: layout === "mixed" ? 4.2 : 0.0,
      y: waterSurfaceY + 0.1 + comY,
      z: 0,
      qx: bqx,
      qy: bqy,
      qz: bqz,
      qw: bqw,
      fixtures: [
        {
          shape: SHAPES.CONVEX_HULL,
          shapeHandle: hullH,
          localX: -comX,
          localY: -comY,
          localZ: 0,
          density: hullDensity,
        },
        {
          shape: SHAPES.BOX,
          localX: ballastX - comX,
          localY: ballastY - comY,
          localZ: 0,
          width: keelSize,
          height: keelSize,
          depth: keelSize,
          density: ballastDensity,
        },
      ],
      canSleep: false,
    });
    boat.setBuoyancy({ linearDrag, angularDrag });
    ctx.registerVisual({
      bodyId: 13,
      shape: "compound",
      colorIndex: 0,
    });

    ctx.setMeta("waterSurfaceY", waterSurfaceY);
    ctx.setMeta("waterDensity", waterDensity);
    ctx.setMeta("ballastY", ballastY);
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const boat = ctx.world.getBodyById(13);
    const waterSurfaceY = ctx.getMeta<number>("waterSurfaceY") ?? 2.4;
    const waterDensity = ctx.getMeta<number>("waterDensity") ?? 1000;

    if (!boat) {
      return {
        draftM: 0,
        submergedVolumeM3: 0,
        submergedFraction: 0,
        cobY: 0,
        cobOffsetX: 0,
        rightingTorqueZ: 0,
        heelAngleDeg: 0,
        hullY: 0,
      };
    }

    const sub = boat.submersion;
    const hullY = boat.y;
    const draftM = Math.max(0, waterSurfaceY - hullY);
    const cobY = sub.center ? sub.center.y : hullY;
    const cobOffsetX = sub.center ? sub.center.x - boat.x : 0;
    const buoyantForce = waterDensity * sub.volume * 9.81;
    const rightingTorqueZ = cobOffsetX * buoyantForce;

    // Local +Y axis rotated to world space gives heel angle from vertical
    const { qx, qy, qz, qw } = boat;
    const upX = 2 * (qx * qy - qw * qz);
    const upY = 1 - 2 * (qx * qx + qz * qz);
    const heelAngleDeg = (Math.atan2(-upX, upY) * 180) / Math.PI;

    return {
      draftM,
      submergedVolumeM3: sub.volume,
      submergedFraction: sub.fraction,
      cobY,
      cobOffsetX,
      rightingTorqueZ,
      heelAngleDeg,
      hullY,
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
  ): InvariantResult[] {
    const results: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];
    const waterSurfaceY = ctx.getMeta<number>("waterSurfaceY") ?? 2.4;
    const ballastY = ctx.getMeta<number>("ballastY") ?? -0.95;

    if (step === 300) {
      const subFrac = measurements.submergedFraction ?? 0;
      const absHeel = Math.abs(measurements.heelAngleDeg ?? 0);
      const hullY = measurements.hullY ?? 0;

      results.push({
        id: "submerged-fraction",
        label: "Partial hull submersion (0.1 < fraction < 0.95)",
        passed: subFrac > 0.1 && subFrac < 0.95,
        step,
        observed: subFrac,
        expected: "0.10 .. 0.95",
        bodyId: 13,
      });

      if (ballastY <= -0.5) {
        results.push({
          id: "self-righting-heel",
          label: "Self-righted heel angle (|heel| < 15 deg)",
          passed: absHeel < 15,
          step,
          observed: absHeel,
          expected: "< 15 deg",
          unit: "deg",
          bodyId: absHeel >= 15 ? 13 : undefined,
        });
      }

      results.push({
        id: "float-height",
        label: "Hull stays afloat near waterline",
        passed: hullY > waterSurfaceY - 1.2,
        step,
        observed: hullY,
        expected: `> ${(waterSurfaceY - 1.2).toFixed(2)} m`,
        unit: "m",
        bodyId: hullY <= waterSurfaceY - 1.2 ? 13 : undefined,
      });
    }

    return results;
  },
};
