import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import type { FixtureOptions } from "../../../../typescript/src/types.js";
import { checkAllBodiesFinite } from "../metrics.js";
import type {
  InvariantResult,
  ScenarioContext,
  ScenarioDefinition,
} from "../types.js";

const DEFAULT_PARAMS = {
  ballastMass: 2400,
  ballastDepthY: -1.1,
  ballastOffsetZ: 0.0,
  cargoCount: 4,
  cargoMass: 450,
  cargoOffsetZ: 0.0,
  waterDensity: 1000,
  dropCraneCargoStep: 0,
} as const;

const WATER_SURFACE_Y = 4.0;
const HULL_LENGTH = 6.0;
const HULL_HEIGHT = 1.2;
const HULL_BEAM = 3.0;
const HULL_DENSITY = 260;

export const cargoHarbourScenario: ScenarioDefinition = {
  id: "cargo-harbour",
  revision: 1,
  title: "Movable-Cargo Harbour",
  summary:
    "Flagship 3D Archimedes buoyancy showcase: a COM-centered ballasted cargo barge moored in a harbour slip with calibrated draft gauges, movable deck containers, ballast counter-trim, and optional scheduled crane drops.",
  category: "flagship",
  tags: [
    "flagship",
    "buoyancy",
    "harbour",
    "cargo",
    "ballast",
    "draft",
    "compound",
    "fluids",
  ],
  learningObjective:
    "Explore hydrostatic equilibrium, metacentric righting torque, draft/freeboard response to off-center cargo loading, ballast compensation, and live cargo handling in 3D buoyancy.",
  requiredCapabilities: ["rigid-body-3d", "buoyancy", "joints-spring"],

  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    {
      key: "ballastMass",
      label: "Keel ballast mass",
      type: "number",
      unit: "kg",
      default: DEFAULT_PARAMS.ballastMass,
      min: 400,
      max: 6000,
      step: 200,
    },
    {
      key: "ballastDepthY",
      label: "Ballast keel depth Y",
      type: "number",
      unit: "m",
      default: DEFAULT_PARAMS.ballastDepthY,
      min: -1.8,
      max: -0.2,
      step: 0.1,
    },
    {
      key: "ballastOffsetZ",
      label: "Ballast lateral offset Z",
      type: "number",
      unit: "m",
      default: DEFAULT_PARAMS.ballastOffsetZ,
      min: -1.2,
      max: 1.2,
      step: 0.1,
    },
    {
      key: "cargoCount",
      label: "Cargo container count",
      type: "number",
      unit: "count",
      default: DEFAULT_PARAMS.cargoCount,
      min: 1,
      max: 8,
      step: 1,
    },
    {
      key: "cargoMass",
      label: "Container mass",
      type: "number",
      unit: "kg",
      default: DEFAULT_PARAMS.cargoMass,
      min: 100,
      max: 1200,
      step: 50,
    },
    {
      key: "cargoOffsetZ",
      label: "Cargo lateral offset Z",
      type: "number",
      unit: "m",
      default: DEFAULT_PARAMS.cargoOffsetZ,
      min: -1.3,
      max: 1.3,
      step: 0.1,
    },
    {
      key: "waterDensity",
      label: "Water density",
      type: "number",
      unit: "kg/m^3",
      default: DEFAULT_PARAMS.waterDensity,
      min: 700,
      max: 1300,
      step: 25,
    },
    {
      key: "dropCraneCargoStep",
      label: "Crane drop step (0 = off)",
      type: "number",
      unit: "step",
      default: DEFAULT_PARAMS.dropCraneCargoStep,
      min: 0,
      max: 210,
      step: 30,
    },
  ],
  presets: [
    {
      id: "reference",
      label: "Reference (Balanced 4-Crate Loading)",
      description:
        "Four centered 450 kg cargo containers over a deep 2,400 kg ballast keel moored along the quay.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 300,
      params: { ...DEFAULT_PARAMS },
      isReference: true,
    },
    {
      id: "starboard-load",
      label: "Starboard Load (Asymmetric Heel)",
      description:
        "Shifts cargo +1.0 m starboard, producing measurable starboard heel and increased draft.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 300,
      params: { ...DEFAULT_PARAMS, cargoOffsetZ: 1.0, ballastOffsetZ: 0.0 },
      isReference: false,
    },
    {
      id: "ballast-compensated",
      label: "Ballast Compensated (Counter-Trim)",
      description:
        "Offsets keel ballast -0.8 m port to counter +1.0 m starboard cargo and restore near-level trim.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 300,
      params: { ...DEFAULT_PARAMS, cargoOffsetZ: 1.0, ballastOffsetZ: -0.8 },
      isReference: false,
    },
    {
      id: "quay-cargo-drop",
      label: "Quay Crane Drop (Step 90)",
      description:
        "Starts with 3 containers and drops a 4th container onto the deck at step 90 via deterministic action schedule.",
      seed: 1,
      dt: 1 / 60,
      targetSteps: 300,
      params: { ...DEFAULT_PARAMS, cargoCount: 3, dropCraneCargoStep: 90 },
      isReference: false,
    },
  ],

  camera: {
    id: "harbour-overview",
    label: "Harbour Slip 3/4",
    projection: "perspective",
    position: [7.8, 7.6, 10.6],
    target: [0, 4.2, -0.4],
    fov: 42,
  },
  cameraPresets: [
    {
      id: "harbour-overview",
      label: "Harbour Slip 3/4",
      projection: "perspective",
      position: [7.8, 7.6, 10.6],
      target: [0, 4.2, -0.4],
      fov: 42,
    },
    {
      id: "draft-gauge",
      label: "Waterline & Draft Gauge",
      projection: "perspective",
      position: [-6.8, 4.45, 5.2],
      target: [-0.8, 3.9, -0.4],
      fov: 38,
    },
    {
      id: "deck-top",
      label: "Cargo Deck Oblique",
      projection: "perspective",
      position: [0.4, 11.4, 6.2],
      target: [0, 4.4, 0],
      fov: 42,
    },
  ],
  defaultOverlays: {
    collisionShapes: true,
    bodyAxes: true,
    jointAnchors: true,
    sleepingState: false,
    waterPlane: true,
    submergedVolumes: true,
  },
  sourceFiles: ["site/src/scenarios/flagship/cargo-harbour.ts"],
  docLinks: [
    { label: "Buoyancy & Aerodynamics", href: "docs/?doc=fluids" },
    { label: "Compound Fixtures & Inertia", href: "docs/?doc=fixtures" },
    { label: "Joints & Mooring Springs", href: "docs/?doc=joints" },
  ],
  relatedTests: ["site/tests/phase6-headless.test.mjs"],

  setup(ctx: ScenarioContext): void {
    const { world, params } = ctx;
    const ballastMass = Number(params.ballastMass ?? DEFAULT_PARAMS.ballastMass);
    const ballastDepthY = Number(
      params.ballastDepthY ?? DEFAULT_PARAMS.ballastDepthY,
    );
    const ballastOffsetZ = Number(
      params.ballastOffsetZ ?? DEFAULT_PARAMS.ballastOffsetZ,
    );
    const cargoCount = Math.max(
      1,
      Math.min(8, Math.round(Number(params.cargoCount ?? DEFAULT_PARAMS.cargoCount))),
    );
    const cargoMass = Number(params.cargoMass ?? DEFAULT_PARAMS.cargoMass);
    const cargoOffsetZ = Number(
      params.cargoOffsetZ ?? DEFAULT_PARAMS.cargoOffsetZ,
    );
    const waterDensity = Number(
      params.waterDensity ?? DEFAULT_PARAMS.waterDensity,
    );
    const dropCraneCargoStep = Math.max(
      0,
      Math.round(Number(params.dropCraneCargoStep ?? DEFAULT_PARAMS.dropCraneCargoStep)),
    );

    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setVelocityIterations(10);
    world.setPositionIterations(4);

    // 1. Seabed plane (id: 1) & harbour water plane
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
      restitution: 0.05,
    });
    ctx.registerVisual({ bodyId: 1, shape: "plane", hiddenInShowcase: true });

    world.setWater({
      surfacePoint: { x: 0, y: WATER_SURFACE_Y, z: 0 },
      normal: { x: 0, y: 1, z: 0 },
      density: waterDensity,
      drag: true,
    });

    // 2. Concrete quay wall (id: 2), pier bollards (ids: 3, 4), breakwater (id: 5), tide-staff (id: 6)
    world.createBody({
      id: 2,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 0,
      y: 2.6,
      z: -4.25,
      shape: SHAPES.BOX,
      width: 14.0,
      height: 5.2,
      depth: 2.4,
      sFriction: 0.75,
      kFriction: 0.65,
      restitution: 0.05,
    });
    ctx.registerVisual({
      bodyId: 2,
      shape: "box",
      size: [14.0, 5.2, 2.4],
      colorIndex: 4,
    });

    const bollardWest = world.createBody({
      id: 3,
      type: BODY_TYPES.FIXED_OBJECT,
      x: -3.2,
      y: 5.45,
      z: -3.3,
      shape: SHAPES.CYLINDER,
      radius: 0.22,
      halfHeight: 0.28,
    });
    ctx.registerVisual({
      bodyId: 3,
      shape: "cylinder",
      radius: 0.22,
      halfHeight: 0.28,
      colorIndex: 1,
    });

    const bollardEast = world.createBody({
      id: 4,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 3.2,
      y: 5.45,
      z: -3.3,
      shape: SHAPES.CYLINDER,
      radius: 0.22,
      halfHeight: 0.28,
    });
    ctx.registerVisual({
      bodyId: 4,
      shape: "cylinder",
      radius: 0.22,
      halfHeight: 0.28,
      colorIndex: 1,
    });

    world.createBody({
      id: 5,
      type: BODY_TYPES.FIXED_OBJECT,
      x: 0,
      y: 2.25,
      z: 6.2,
      shape: SHAPES.BOX,
      width: 14.0,
      height: 4.5,
      depth: 1.6,
      sFriction: 0.7,
      kFriction: 0.6,
      restitution: 0.05,
    });
    ctx.registerVisual({
      bodyId: 5,
      shape: "box",
      size: [14.0, 4.5, 1.6],
      colorIndex: 4,
    });

    // Calibrated quay tide-staff gauge (id: 6) with 0.4 m graduation bars around y = 4.0 m
    const staffFixtures: FixtureOptions[] = [];
    for (let i = -2; i <= 2; i++) {
      staffFixtures.push({
        shape: SHAPES.BOX,
        localX: 0,
        localY: i * 0.4,
        localZ: 0,
        width: i === 0 ? 0.42 : 0.26,
        height: 0.14,
        depth: 0.1,
        isSensor: true,
      });
    }
    world.createBody({
      id: 6,
      type: BODY_TYPES.FIXED_OBJECT,
      x: -5.1,
      y: WATER_SURFACE_Y,
      z: -2.98,
      fixtures: staffFixtures,
    });
    ctx.registerVisual({ bodyId: 6, shape: "compound", colorIndex: 2 });

    // 3. Ballasted Cargo Barge (id: 10) with analytic COM centering
    const hullVol = HULL_LENGTH * HULL_HEIGHT * HULL_BEAM;
    const hullMass = hullVol * HULL_DENSITY;

    const railH = 0.34;
    const railT = 0.16;
    const railDensity = 200;
    const railY = HULL_HEIGHT * 0.5 + railH * 0.5;
    const sideRailVol = HULL_LENGTH * railH * railT;
    const endRailVol = (HULL_BEAM - 2 * railT) * railH * railT;
    const sideRailMass = sideRailVol * railDensity;
    const endRailMass = endRailVol * railDensity;

    const keelW = 3.2;
    const keelH = 0.35;
    const keelD = 0.5;
    const keelVol = keelW * keelH * keelD;
    const keelDensity = ballastMass / keelVol;

    const totalMass =
      hullMass + 2 * sideRailMass + 2 * endRailMass + ballastMass;
    const comX = 0;
    const comY =
      (2 * sideRailMass * railY +
        2 * endRailMass * railY +
        ballastMass * ballastDepthY) /
      totalMass;
    const comZ = (ballastMass * ballastOffsetZ) / totalMass;

    const bargeFixtures: FixtureOptions[] = [
      // Main buoyant hull
      {
        shape: SHAPES.BOX,
        localX: -comX,
        localY: -comY,
        localZ: -comZ,
        width: HULL_LENGTH,
        height: HULL_HEIGHT,
        depth: HULL_BEAM,
        density: HULL_DENSITY,
        sFriction: 0.85,
        kFriction: 0.75,
        restitution: 0.05,
      },
      // Port & starboard deck coaming rails
      {
        shape: SHAPES.BOX,
        localX: -comX,
        localY: railY - comY,
        localZ: -(HULL_BEAM * 0.5 - railT * 0.5) - comZ,
        width: HULL_LENGTH,
        height: railH,
        depth: railT,
        density: railDensity,
        sFriction: 0.7,
        kFriction: 0.6,
        restitution: 0.05,
      },
      {
        shape: SHAPES.BOX,
        localX: -comX,
        localY: railY - comY,
        localZ: +(HULL_BEAM * 0.5 - railT * 0.5) - comZ,
        width: HULL_LENGTH,
        height: railH,
        depth: railT,
        density: railDensity,
        sFriction: 0.7,
        kFriction: 0.6,
        restitution: 0.05,
      },
      // Bow & stern deck coaming rails
      {
        shape: SHAPES.BOX,
        localX: -(HULL_LENGTH * 0.5 - railT * 0.5) - comX,
        localY: railY - comY,
        localZ: -comZ,
        width: railT,
        height: railH,
        depth: HULL_BEAM - 2 * railT,
        density: railDensity,
        sFriction: 0.7,
        kFriction: 0.6,
        restitution: 0.05,
      },
      {
        shape: SHAPES.BOX,
        localX: +(HULL_LENGTH * 0.5 - railT * 0.5) - comX,
        localY: railY - comY,
        localZ: -comZ,
        width: railT,
        height: railH,
        depth: HULL_BEAM - 2 * railT,
        density: railDensity,
        sFriction: 0.7,
        kFriction: 0.6,
        restitution: 0.05,
      },
      // Dense ballast keel
      {
        shape: SHAPES.BOX,
        localX: -comX,
        localY: ballastDepthY - comY,
        localZ: ballastOffsetZ - comZ,
        width: keelW,
        height: keelH,
        depth: keelD,
        density: keelDensity,
        sFriction: 0.6,
        kFriction: 0.5,
        restitution: 0.05,
      },
      // Non-interfering calibrated hull draft markers (isSensor: true)
      {
        shape: SHAPES.BOX,
        localX: -comX,
        localY: -0.25 - comY,
        localZ: HULL_BEAM * 0.5 + 0.03 - comZ,
        width: HULL_LENGTH * 0.85,
        height: 0.08,
        depth: 0.04,
        isSensor: true,
      },
      {
        shape: SHAPES.BOX,
        localX: -comX,
        localY: 0.25 - comY,
        localZ: HULL_BEAM * 0.5 + 0.03 - comZ,
        width: HULL_LENGTH * 0.85,
        height: 0.08,
        depth: 0.04,
        isSensor: true,
      },
    ];

    // Start barge near hydrostatic equilibrium so settling is smooth
    const hullCenterInitY = WATER_SURFACE_Y + 0.08;
    const bargeInitY = hullCenterInitY + comY;
    const bargeInitZ = -0.35 + comZ;

    const barge = world.createBody({
      id: 10,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: 0,
      y: bargeInitY,
      z: bargeInitZ,
      fixtures: bargeFixtures,
      linearDamping: 0.15,
      angularDamping: 0.25,
      canSleep: false,
    });
    barge.setBuoyancy({ linearDrag: 2.6, angularDrag: 3.4 });
    ctx.registerVisual({ bodyId: 10, shape: "compound", colorIndex: 0 });

    // Compliant quay mooring springs (ids: 100, 101) keep barge in berth
    // without restricting heave, heel, or trim
    world.createSpringJoint(bollardWest, barge, {
      id: 100,
      anchorA: { x: 0, y: 0, z: 0 },
      anchorB: {
        x: -2.75 - comX,
        y: HULL_HEIGHT * 0.5 - comY,
        z: -HULL_BEAM * 0.5 - comZ,
      },
      length: 1.8,
      frequencyHz: 0.45,
      dampingRatio: 0.75,
    });
    world.createSpringJoint(bollardEast, barge, {
      id: 101,
      anchorA: { x: 0, y: 0, z: 0 },
      anchorB: {
        x: 2.75 - comX,
        y: HULL_HEIGHT * 0.5 - comY,
        z: -HULL_BEAM * 0.5 - comZ,
      },
      length: 1.8,
      frequencyHz: 0.45,
      dampingRatio: 0.75,
    });

    // 4. Movable Cargo Containers (ids: 20 .. 20 + cargoCount - 1)
    const crateW = 1.05;
    const crateH = 0.85;
    const crateD = 0.95;
    const crateVol = crateW * crateH * crateD;
    const crateDensity = cargoMass / crateVol;
    const maxSafeOffsetZ = HULL_BEAM * 0.5 - railT - crateD * 0.5 - 0.04;
    const clampedOffsetZ = Math.max(
      -maxSafeOffsetZ,
      Math.min(maxSafeOffsetZ, cargoOffsetZ),
    );
    const deckInitY = hullCenterInitY + HULL_HEIGHT * 0.5;
    const deckCenterZ = -0.35;

    const cargoIds: number[] = [];
    for (let i = 0; i < cargoCount; i++) {
      const col = i % 4;
      const tier = Math.floor(i / 4);
      const countInRow = Math.min(4, cargoCount - tier * 4);
      const spacing = 1.25;
      const startX = -0.5 * (countInRow - 1) * spacing;
      const cx = startX + col * spacing;
      const cy = deckInitY + crateH * 0.5 + 0.04 + tier * (crateH + 0.04);
      const cz = deckCenterZ + clampedOffsetZ;
      const id = 20 + i;

      const crate = world.createBody({
        id,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        x: cx,
        y: cy,
        z: cz,
        shape: SHAPES.BOX,
        width: crateW,
        height: crateH,
        depth: crateD,
        density: crateDensity,
        sFriction: 0.8,
        kFriction: 0.7,
        restitution: 0.05,
        canSleep: false,
      });
      crate.setBuoyancy({ linearDrag: 2.0, angularDrag: 2.2 });
      ctx.registerVisual({
        bodyId: id,
        shape: "box",
        size: [crateW, crateH, crateD],
        colorIndex: (i % 3) + 1,
      });
      cargoIds.push(id);
    }

    // Optional deterministic scheduled crane container drop (id: 40)
    if (dropCraneCargoStep > 0) {
      ctx.scheduleScenarioAction({
        step: dropCraneCargoStep,
        type: "spawnBody",
        payload: {
          id: 40,
          shape: "box",
          x: 0.0,
          y: deckInitY + 2.35,
          z: deckCenterZ + clampedOffsetZ,
          width: crateW,
          height: crateH,
          depth: crateD,
          density: crateDensity,
          colorIndex: 3,
        },
      });
    }

    ctx.setMeta("comY", comY);
    ctx.setMeta("comZ", comZ);
    ctx.setMeta("waterDensity", waterDensity);
    ctx.setMeta("cargoIds", cargoIds);
    ctx.setMeta("cargoCount", cargoCount);
    ctx.setMeta("cargoOffsetZ", cargoOffsetZ);
    ctx.setMeta("droppedInitialized", false);
  },

  measure(ctx: ScenarioContext): Record<string, number> {
    const { world } = ctx;
    const barge = world.getBodyById(10);
    const comY = ctx.getMeta<number>("comY") ?? 0;
    const comZ = ctx.getMeta<number>("comZ") ?? 0;
    const waterDensity =
      ctx.getMeta<number>("waterDensity") ?? DEFAULT_PARAMS.waterDensity;
    const cargoIds = ctx.getMeta<number[]>("cargoIds") ?? [];

    // Enable buoyancy on the scheduled crane-dropped crate when it spawns
    if (!ctx.getMeta<boolean>("droppedInitialized")) {
      const dropped = world.getBodyById(40);
      if (dropped) {
        dropped.setBuoyancy({ linearDrag: 2.0, angularDrag: 2.2 });
        if (!cargoIds.includes(40)) {
          cargoIds.push(40);
        }
        ctx.setMeta("droppedInitialized", true);
      }
    }

    if (!barge) {
      return {
        bargeDraftM: 0,
        freeboardM: 0,
        heelAngleDeg: 0,
        trimAngleDeg: 0,
        submergedVolumeM3: 0,
        submergedFraction: 0,
        cobY: 0,
        rightingTorqueNm: 0,
        cargoOnDeckCount: 0,
        totalCargoMassKg: 0,
        bargeY: 0,
      };
    }

    const sub = barge.submersion;
    const deckWorld = barge.localToWorld({
      x: 0,
      y: HULL_HEIGHT * 0.5 - comY,
      z: -comZ,
    });
    const bottomWorld = barge.localToWorld({
      x: 0,
      y: -HULL_HEIGHT * 0.5 - comY,
      z: -comZ,
    });

    const freeboardM = deckWorld.y - WATER_SURFACE_Y;
    const bargeDraftM = Math.max(0, WATER_SURFACE_Y - bottomWorld.y);
    const cobY = sub.center ? sub.center.y : barge.y;
    const cobOffsetZ = sub.center ? sub.center.z - barge.z : 0;
    const buoyantForce = waterDensity * sub.volume * 9.81;
    const rightingTorqueNm = cobOffsetZ * buoyantForce;

    // World-space local +Y axis -> roll (heel around X, +Z dip positive) & pitch (trim around Z)
    const { qx, qy, qz, qw } = barge;
    const upX = 2 * (qx * qy - qw * qz);
    const upY = 1 - 2 * (qx * qx + qz * qz);
    const upZ = 2 * (qy * qz + qw * qx);
    const heelAngleDeg = (Math.atan2(upZ, upY) * 180) / Math.PI;
    const trimAngleDeg = (Math.atan2(upX, upY) * 180) / Math.PI;

    let cargoOnDeckCount = 0;
    let totalCargoMassKg = 0;
    for (const id of cargoIds) {
      const crate = world.getBodyById(id);
      if (!crate) continue;
      totalCargoMassKg += crate.mass;
      const localPos = barge.worldToLocal({ x: crate.x, y: crate.y, z: crate.z });
      const aboveDeck = localPos.y > HULL_HEIGHT * 0.5 - comY - 0.15;
      const insideHullPlan =
        Math.abs(localPos.x) <= HULL_LENGTH * 0.55 &&
        Math.abs(localPos.z + comZ) <= HULL_BEAM * 0.6;
      if (aboveDeck && insideHullPlan) {
        cargoOnDeckCount++;
      }
    }

    return {
      bargeDraftM,
      freeboardM,
      heelAngleDeg,
      trimAngleDeg,
      submergedVolumeM3: sub.volume,
      submergedFraction: sub.fraction,
      cobY,
      rightingTorqueNm,
      cargoOnDeckCount,
      totalCargoMassKg,
      bargeY: barge.y,
    };
  },

  checkInvariants(
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
  ): InvariantResult[] {
    const results: InvariantResult[] = [checkAllBodiesFinite(ctx.world, step)];

    if (step === 300) {
      const cargoCount =
        ctx.getMeta<number>("cargoCount") ?? DEFAULT_PARAMS.cargoCount;
      const cargoOffsetZ =
        ctx.getMeta<number>("cargoOffsetZ") ?? DEFAULT_PARAMS.cargoOffsetZ;
      const subFrac = measurements.submergedFraction ?? 0;
      const freeboard = measurements.freeboardM ?? 0;
      const absHeel = Math.abs(measurements.heelAngleDeg ?? 0);
      const absTrim = Math.abs(measurements.trimAngleDeg ?? 0);
      const onDeck = measurements.cargoOnDeckCount ?? 0;

      results.push({
        id: "barge-afloat",
        label: "Barge stays afloat (0.15 < submersion < 0.92 & freeboard > 0.05 m)",
        passed: subFrac > 0.15 && subFrac < 0.92 && freeboard > 0.05,
        step,
        observed: subFrac,
        expected: "submersion 0.15..0.92 & freeboard > 0.05 m",
        bodyId: 10,
        message: `submergedFraction=${subFrac.toFixed(3)}, freeboardM=${freeboard.toFixed(3)}`,
      });

      const isBalanced = Math.abs(cargoOffsetZ) < 0.1;
      const stabilityPassed = isBalanced
        ? absHeel < 12 && absTrim < 12
        : absHeel < 45;
      results.push({
        id: "barge-stability",
        label: isBalanced
          ? "Balanced trim stability (|heel| < 12 deg & |trim| < 12 deg)"
          : "Asymmetric load stays upright (|heel| < 45 deg)",
        passed: stabilityPassed,
        step,
        observed: absHeel,
        expected: isBalanced ? "|heel| < 12 deg & |trim| < 12 deg" : "|heel| < 45 deg",
        unit: "deg",
        bodyId: stabilityPassed ? undefined : 10,
        message: `heel=${absHeel.toFixed(2)} deg, trim=${absTrim.toFixed(2)} deg`,
      });

      results.push({
        id: "cargo-retained",
        label: "All initial cargo containers remain supported on deck",
        passed: onDeck >= cargoCount,
        step,
        observed: onDeck,
        expected: `>= ${cargoCount}`,
      });
    }

    return results;
  },
};
