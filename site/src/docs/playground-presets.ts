import {
  BODY_TYPES,
  SHAPES,
} from "../../../typescript/src/constants.js";
import type { World } from "../../../typescript/src/world.js";
import { computeMechanicalEnergy, quatFromAxisAngle } from "../scenarios/metrics.js";
import type { VisualHint } from "../scenarios/types.js";
import type {
  PlaygroundParamValue,
  PlaygroundPreset,
} from "./types.js";

function num(
  params: Record<string, PlaygroundParamValue>,
  key: string,
  fallback: number,
): number {
  const v = Number(params[key]);
  return Number.isFinite(v) ? v : fallback;
}

function bool(
  params: Record<string, PlaygroundParamValue>,
  key: string,
  fallback: boolean,
): boolean {
  const v = params[key];
  if (typeof v === "boolean") return v;
  if (typeof v === "string") return v === "true" || v === "1";
  return fallback;
}

function fmt(n: number): string {
  return Number(n.toFixed(3)).toString();
}

function wrapStandaloneHtml(bodyLines: string[]): string {
  return [
    '<script src="gearbox3d.js"></script>',
    '<script type="module">',
    "  const gearbox = window.gearbox3d;",
    "  const BODY_TYPES = gearbox.bodyTypes;",
    "  const SHAPES = gearbox.shapes;",
    "  const QUERY_FLAGS = gearbox.queryFlags;",
    ...bodyLines.map((l) => (l ? `  ${l}` : "")),
    "</script>",
  ].join("\n");
}

function wrapNpmTs(imports: string[], bodyLines: string[]): string {
  const named = imports.length > 0 ? `, { ${imports.join(", ")} }` : "";
  return [
    `import gearbox${named} from "gearbox3d";`,
    "",
    ...bodyLines,
  ].join("\n");
}

export function resolvePlaygroundParams(
  preset: PlaygroundPreset,
  overrides: Record<string, PlaygroundParamValue> = {},
): Record<string, PlaygroundParamValue> {
  const out: Record<string, PlaygroundParamValue> = {};
  for (const spec of preset.params) {
    const raw = overrides[spec.key];
    if (raw === undefined) {
      out[spec.key] = spec.default;
      continue;
    }
    if (spec.type === "boolean") {
      out[spec.key] = bool({ [spec.key]: raw }, spec.key, Boolean(spec.default));
    } else {
      let v = Number(raw);
      if (!Number.isFinite(v)) v = Number(spec.default);
      if (spec.min !== undefined && v < spec.min) v = spec.min;
      if (spec.max !== undefined && v > spec.max) v = spec.max;
      out[spec.key] = v;
    }
  }
  return out;
}

const freeFallBouncePreset: PlaygroundPreset = {
  id: "free-fall-bounce",
  title: "Gravity, Restitution & 3D KRB",
  subtitle: "Rigid-Body Bounce & Energy Conservation",
  summary:
    "Drop a tilted spinning box onto a static plane and compare energy conservation with 3D Kinematic Restitution Balancing toggled on or off.",
  linkedExampleHref:
    "../examples/?scene=spinning-oblique-bounce&preset=reference&seed=1",
  linkedGuideSlug: "collisions",
  camera: {
    id: "bounce-cam",
    label: "Bounce View",
    projection: "perspective",
    position: [5.2, 4.0, 6.8],
    target: [0, 2.0, 0],
    fov: 42,
  },
  params: [
    {
      key: "gravityY",
      label: "Gravity Y",
      type: "number",
      unit: "m/s²",
      default: -9.81,
      min: -20,
      max: -1,
      step: 0.5,
    },
    {
      key: "dropHeight",
      label: "Drop height",
      type: "number",
      unit: "m",
      default: 4.0,
      min: 1.5,
      max: 8.0,
      step: 0.25,
    },
    {
      key: "restitution",
      label: "Restitution",
      type: "number",
      default: 0.95,
      min: 0.0,
      max: 1.0,
      step: 0.05,
    },
    {
      key: "hasKrb",
      label: "Enable 3D KRB",
      type: "boolean",
      default: true,
    },
    {
      key: "initialSpin",
      label: "Initial spin",
      type: "number",
      unit: "rad/s",
      default: 2.5,
      min: 0.0,
      max: 8.0,
      step: 0.25,
    },
  ],
  setup(world, params, registerVisual, meta) {
    const gravityY = num(params, "gravityY", -9.81);
    const dropHeight = num(params, "dropHeight", 4.0);
    const restitution = num(params, "restitution", 0.95);
    const hasKrb = bool(params, "hasKrb", true);
    const initialSpin = num(params, "initialSpin", 2.5);

    world.setTimeStep(1 / 60);
    world.setGravity(0, gravityY, 0);
    world.setHasKrb(hasKrb);

    world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      shape: SHAPES.PLANE,
      nx: 0,
      ny: 1,
      nz: 0,
      restitution,
      sFriction: 0.1,
      kFriction: 0.1,
    });
    registerVisual({ bodyId: 1, shape: "plane", hiddenInShowcase: true });

    const [qx, qy, qz, qw] = quatFromAxisAngle(0.4, 0.2, 0.9, 0.55);
    world.createBody({
      id: 2,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: 0,
      y: dropHeight,
      z: 0,
      qx,
      qy,
      qz,
      qw,
      wx: initialSpin * 0.6,
      wy: initialSpin * 0.3,
      wz: initialSpin,
      shape: SHAPES.BOX,
      width: 1.1,
      height: 0.8,
      depth: 0.9,
      density: 1.0,
      restitution,
      sFriction: 0.1,
      kFriction: 0.1,
      linearDamping: 0,
      angularDamping: 0,
      canSleep: false,
    });
    registerVisual({
      bodyId: 2,
      shape: "box",
      size: [1.1, 0.8, 0.9],
      colorIndex: 0,
    });

    const e0 = computeMechanicalEnergy(world, Math.abs(gravityY));
    meta.set("gravityMag", Math.abs(gravityY));
    meta.set("initialEnergyJ", Math.max(e0, 1e-6));
  },
  measure(world, _params, step, meta) {
    const body = world.getBodyById(2);
    const gMag = (meta.get("gravityMag") as number | undefined) ?? 9.81;
    const e0 = (meta.get("initialEnergyJ") as number | undefined) ?? 1;
    const eNow = computeMechanicalEnergy(world, gMag);
    const speedMps = body ? Math.hypot(body.vx, body.vy, body.vz) : 0;
    return {
      readouts: {
        bodyY: body ? body.y : 0,
        speedMps,
        energyRatio: eNow / e0,
        step,
      },
    };
  },
  generateCode(params, format) {
    const gravityY = num(params, "gravityY", -9.81);
    const dropHeight = num(params, "dropHeight", 4.0);
    const restitution = num(params, "restitution", 0.95);
    const hasKrb = bool(params, "hasKrb", true);
    const initialSpin = num(params, "initialSpin", 2.5);
    const lines = [
      'await gearbox.init({ mode: "st" });',
      "const world = gearbox.createWorld();",
      `world.setGravity(0, ${fmt(gravityY)}, 0);`,
      "world.setTimeStep(1 / 60);",
      `world.setHasKrb(${String(hasKrb)});`,
      "",
      "world.createBody({",
      "  id: 1,",
      "  type: BODY_TYPES.FIXED_OBJECT,",
      "  shape: SHAPES.PLANE,",
      `  restitution: ${fmt(restitution)},`,
      "});",
      "",
      "const box = world.createBody({",
      "  id: 2,",
      "  type: BODY_TYPES.DYNAMIC_OBJECT,",
      `  y: ${fmt(dropHeight)},`,
      `  wx: ${fmt(initialSpin * 0.6)},`,
      `  wy: ${fmt(initialSpin * 0.3)},`,
      `  wz: ${fmt(initialSpin)},`,
      "  shape: SHAPES.BOX,",
      "  width: 1.1,",
      "  height: 0.8,",
      "  depth: 0.9,",
      `  restitution: ${fmt(restitution)},`,
      "  linearDamping: 0,",
      "  angularDamping: 0,",
      "  canSleep: false,",
      "});",
      "",
      "for (let i = 0; i < 60; i++) world.step();",
      "if (!Number.isFinite(box.y)) throw new Error('Non-finite box pose');",
      "world.destroy();",
    ];
    return format === "standalone"
      ? wrapStandaloneHtml(lines)
      : wrapNpmTs(["BODY_TYPES", "SHAPES"], lines);
  },
};

const springSuspensionPreset: PlaygroundPreset = {
  id: "spring-suspension",
  title: "Interleaved PGS Spring Suspension",
  subtitle: "Soft SpringJoint Carrying a Contacting Load",
  summary:
    "Adjust payload mass, natural frequency (Hz), damping ratio, and rest length on a spring-suspended platform solved in interleaved PGS order.",
  linkedExampleHref:
    "../examples/?scene=loaded-spring&preset=reference&seed=1",
  linkedGuideSlug: "joints",
  showJoints: true,
  camera: {
    id: "spring-cam",
    label: "Suspension View",
    projection: "perspective",
    position: [5.4, 4.1, 7.6],
    target: [0, 2.7, 0],
    fov: 42,
  },
  params: [
    {
      key: "loadMass",
      label: "Load mass",
      type: "number",
      unit: "kg",
      default: 2.0,
      min: 0.5,
      max: 10.0,
      step: 0.5,
    },
    {
      key: "frequencyHz",
      label: "Spring frequency",
      type: "number",
      unit: "Hz",
      default: 3.0,
      min: 0.5,
      max: 8.0,
      step: 0.25,
    },
    {
      key: "dampingRatio",
      label: "Damping ratio",
      type: "number",
      default: 0.6,
      min: 0.05,
      max: 1.5,
      step: 0.05,
    },
    {
      key: "restLength",
      label: "Rest length",
      type: "number",
      unit: "m",
      default: 1.6,
      min: 0.8,
      max: 2.6,
      step: 0.1,
    },
  ],
  setup(world, params, registerVisual, meta) {
    const loadMass = num(params, "loadMass", 2.0);
    const frequencyHz = num(params, "frequencyHz", 3.0);
    const dampingRatio = num(params, "dampingRatio", 0.6);
    const restLength = num(params, "restLength", 1.6);

    world.setTimeStep(1 / 60);
    world.setGravity(0, -9.81, 0);
    world.setVelocityIterations(10);
    world.setPositionIterations(4);

    world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      shape: SHAPES.PLANE,
    });
    registerVisual({ bodyId: 1, shape: "plane", hiddenInShowcase: true });

    const anchorY = 4.6;
    const anchor = world.createBody({
      id: 2,
      type: BODY_TYPES.FIXED_OBJECT,
      y: anchorY,
      shape: SHAPES.SPHERE,
      radius: 0.22,
      isSensor: true,
    });
    registerVisual({ bodyId: 2, shape: "sphere", radius: 0.22, colorIndex: 1 });

    const platformY = anchorY - restLength;
    const platform = world.createBody({
      id: 10,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      y: platformY,
      shape: SHAPES.BOX,
      width: 2.0,
      height: 0.4,
      depth: 2.0,
      density: 2.0 / 1.6,
      sFriction: 0.8,
      kFriction: 0.7,
      canSleep: false,
    });
    registerVisual({
      bodyId: 10,
      shape: "box",
      size: [2.0, 0.4, 2.0],
      colorIndex: 2,
    });

    world.createSpringJoint(anchor, platform, {
      id: 100,
      anchorA: { x: 0, y: 0, z: 0 },
      anchorB: { x: 0, y: 0, z: 0 },
      length: restLength,
      frequencyHz,
      dampingRatio,
    });

    world.createBody({
      id: 11,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      y: platformY + 0.7,
      shape: SHAPES.BOX,
      width: 1.0,
      height: 1.0,
      depth: 1.0,
      density: loadMass,
      sFriction: 0.8,
      kFriction: 0.7,
      canSleep: false,
    });
    registerVisual({
      bodyId: 11,
      shape: "box",
      size: [1.0, 1.0, 1.0],
      colorIndex: 0,
    });

    meta.set("restLength", restLength);
  },
  measure(world, _params, step, meta) {
    const restLength = (meta.get("restLength") as number | undefined) ?? 1.6;
    const anchor = world.getBodyById(2);
    const platform = world.getBodyById(10);
    const spring = world.getJointById(100);
    const len =
      anchor && platform
        ? Math.hypot(
            platform.x - anchor.x,
            platform.y - anchor.y,
            platform.z - anchor.z,
          )
        : restLength;
    const rf = spring?.getReactionForce() ?? { x: 0, y: 0, z: 0 };
    return {
      readouts: {
        platformY: platform ? platform.y : 0,
        springErrorM: len - restLength,
        reactionForceN: Math.hypot(rf.x, rf.y, rf.z),
        step,
      },
    };
  },
  generateCode(params, format) {
    const loadMass = num(params, "loadMass", 2.0);
    const frequencyHz = num(params, "frequencyHz", 3.0);
    const dampingRatio = num(params, "dampingRatio", 0.6);
    const restLength = num(params, "restLength", 1.6);
    const platformY = 4.6 - restLength;
    const lines = [
      'await gearbox.init({ mode: "st" });',
      "const world = gearbox.createWorld();",
      "world.setGravity(0, -9.81, 0);",
      "world.setTimeStep(1 / 60);",
      "",
      "const anchor = world.createBody({",
      "  id: 1, type: BODY_TYPES.FIXED_OBJECT, y: 4.6,",
      "  shape: SHAPES.SPHERE, radius: 0.2, isSensor: true,",
      "});",
      "const platform = world.createBody({",
      `  id: 2, type: BODY_TYPES.DYNAMIC_OBJECT, y: ${fmt(platformY)},`,
      "  shape: SHAPES.BOX, width: 2, height: 0.4, depth: 2, density: 1.25, canSleep: false,",
      "});",
      "const spring = world.createSpringJoint(anchor, platform, {",
      "  id: 10, anchorA: { x: 0, y: 0, z: 0 }, anchorB: { x: 0, y: 0, z: 0 },",
      `  length: ${fmt(restLength)}, frequencyHz: ${fmt(frequencyHz)}, dampingRatio: ${fmt(dampingRatio)},`,
      "});",
      "world.createBody({",
      `  id: 3, type: BODY_TYPES.DYNAMIC_OBJECT, y: ${fmt(platformY + 0.7)},`,
      `  shape: SHAPES.BOX, width: 1, height: 1, depth: 1, density: ${fmt(loadMass)}, canSleep: false,`,
      "});",
      "",
      "for (let i = 0; i < 60; i++) world.step();",
      "const rf = spring.getReactionForce();",
      "if (!Number.isFinite(rf.y)) throw new Error('Non-finite spring reaction');",
      "world.destroy();",
    ];
    return format === "standalone"
      ? wrapStandaloneHtml(lines)
      : wrapNpmTs(["BODY_TYPES", "SHAPES"], lines);
  },
};

const buoyancyFloatPreset: PlaygroundPreset = {
  id: "buoyancy-float",
  title: "3D Archimedes Buoyancy & Drag",
  subtitle: "Submerged Volume & Equilibrium Draft",
  summary:
    "Tune body density, water density, hydrodynamic drag, and drop elevation to watch Archimedes buoyancy settle into hydrostatic equilibrium.",
  linkedExampleHref:
    "../examples/?scene=floating-hull&preset=reference&seed=1",
  linkedGuideSlug: "fluids",
  showWater: true,
  camera: {
    id: "buoyancy-cam",
    label: "Waterline View",
    projection: "perspective",
    position: [4.8, 3.8, 6.4],
    target: [0, 2.0, 0],
    fov: 42,
  },
  params: [
    {
      key: "boxDensity",
      label: "Box density",
      type: "number",
      unit: "kg/m³",
      default: 500,
      min: 200,
      max: 1200,
      step: 50,
    },
    {
      key: "waterDensity",
      label: "Water density",
      type: "number",
      unit: "kg/m³",
      default: 1000,
      min: 700,
      max: 1300,
      step: 25,
    },
    {
      key: "linearDrag",
      label: "Hydro linear drag",
      type: "number",
      default: 2.5,
      min: 0.0,
      max: 6.0,
      step: 0.25,
    },
    {
      key: "dropY",
      label: "Initial drop Y",
      type: "number",
      unit: "m",
      default: 3.2,
      min: 1.5,
      max: 4.5,
      step: 0.1,
    },
  ],
  setup(world, params, registerVisual) {
    const boxDensity = num(params, "boxDensity", 500);
    const waterDensity = num(params, "waterDensity", 1000);
    const linearDrag = num(params, "linearDrag", 2.5);
    const dropY = num(params, "dropY", 3.2);

    world.setTimeStep(1 / 60);
    world.setGravity(0, -9.81, 0);

    world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      shape: SHAPES.PLANE,
    });
    registerVisual({ bodyId: 1, shape: "plane", hiddenInShowcase: true });

    world.setWater({
      surfacePoint: { x: 0, y: 2.2, z: 0 },
      normal: { x: 0, y: 1, z: 0 },
      density: waterDensity,
      drag: true,
    });

    const [qx, qy, qz, qw] = quatFromAxisAngle(0, 0, 1, 0.25);
    const box = world.createBody({
      id: 2,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      y: dropY,
      qx,
      qy,
      qz,
      qw,
      shape: SHAPES.BOX,
      width: 1.3,
      height: 1.0,
      depth: 1.1,
      density: boxDensity,
      canSleep: false,
    });
    box.setBuoyancy({ linearDrag, angularDrag: linearDrag + 0.5 });
    registerVisual({
      bodyId: 2,
      shape: "box",
      size: [1.3, 1.0, 1.1],
      colorIndex: 0,
    });
  },
  measure(world, _params, step) {
    const box = world.getBodyById(2);
    const sub = box?.submersion ?? { volume: 0, fraction: 0, center: null };
    return {
      readouts: {
        bodyY: box ? box.y : 0,
        submergedFraction: sub.fraction,
        submergedVolumeM3: sub.volume,
        step,
      },
    };
  },
  generateCode(params, format) {
    const boxDensity = num(params, "boxDensity", 500);
    const waterDensity = num(params, "waterDensity", 1000);
    const linearDrag = num(params, "linearDrag", 2.5);
    const dropY = num(params, "dropY", 3.2);
    const lines = [
      'await gearbox.init({ mode: "st" });',
      "const world = gearbox.createWorld();",
      "world.setGravity(0, -9.81, 0);",
      "world.setWater({",
      "  surfacePoint: { x: 0, y: 2.2, z: 0 },",
      "  normal: { x: 0, y: 1, z: 0 },",
      `  density: ${fmt(waterDensity)},`,
      "  drag: true,",
      "});",
      "",
      "const crate = world.createBody({",
      "  id: 1, type: BODY_TYPES.DYNAMIC_OBJECT,",
      `  y: ${fmt(dropY)},`,
      "  shape: SHAPES.BOX, width: 1.3, height: 1.0, depth: 1.1,",
      `  density: ${fmt(boxDensity)}, canSleep: false,`,
      "});",
      `crate.setBuoyancy({ linearDrag: ${fmt(linearDrag)}, angularDrag: ${fmt(linearDrag + 0.5)} });`,
      "",
      "for (let i = 0; i < 90; i++) world.step();",
      "if (!Number.isFinite(crate.submersion.fraction)) throw new Error('Invalid submersion');",
      "world.destroy();",
    ];
    return format === "standalone"
      ? wrapStandaloneHtml(lines)
      : wrapNpmTs(["BODY_TYPES", "SHAPES"], lines);
  },
};

const spatialRaycastPreset: PlaygroundPreset = {
  id: "spatial-raycast",
  title: "BVH Raycast & Radius Query",
  subtitle: "Zero-Copy 3D Spatial Queries",
  summary:
    "Sweep a horizontal 3D ray and sphere overlap probe across a line of rigid-body targets to inspect exact BVH hit IDs, distances, and counts.",
  linkedExampleHref:
    "../examples/?scene=batch-spatial-queries&preset=reference&seed=1",
  linkedGuideSlug: "queries",
  camera: {
    id: "query-cam",
    label: "Spatial Query View",
    projection: "perspective",
    position: [0.2, 5.4, 9.6],
    target: [0, 1.4, 0],
    fov: 42,
  },
  params: [
    {
      key: "rayElevationY",
      label: "Ray elevation Y",
      type: "number",
      unit: "m",
      default: 1.2,
      min: 0.5,
      max: 3.5,
      step: 0.1,
    },
    {
      key: "queryRadius",
      label: "Overlap sphere radius",
      type: "number",
      unit: "m",
      default: 1.8,
      min: 0.5,
      max: 3.5,
      step: 0.1,
    },
    {
      key: "targetCount",
      label: "Target count",
      type: "number",
      unit: "count",
      default: 5,
      min: 3,
      max: 9,
      step: 1,
    },
  ],
  setup(world, params, registerVisual) {
    const targetCount = Math.max(
      3,
      Math.min(9, Math.round(num(params, "targetCount", 5))),
    );
    world.setTimeStep(1 / 60);
    world.setGravity(0, 0, 0);

    world.createBody({
      id: 1,
      type: BODY_TYPES.FIXED_OBJECT,
      shape: SHAPES.PLANE,
    });
    registerVisual({ bodyId: 1, shape: "plane", hiddenInShowcase: true });

    for (let i = 0; i < targetCount; i++) {
      const tx = (i - (targetCount - 1) * 0.5) * 1.4;
      const ty = 0.8 + (i % 3) * 0.7;
      const id = 10 + i;
      world.createBody({
        id,
        type: BODY_TYPES.FIXED_OBJECT,
        x: tx,
        y: ty,
        z: 0,
        shape: i % 2 === 0 ? SHAPES.BOX : SHAPES.SPHERE,
        width: 0.9,
        height: 0.9,
        depth: 0.9,
        radius: 0.5,
      });
      if (i % 2 === 0) {
        registerVisual({
          bodyId: id,
          shape: "box",
          size: [0.9, 0.9, 0.9],
          colorIndex: i % 4,
        });
      } else {
        registerVisual({
          bodyId: id,
          shape: "sphere",
          radius: 0.5,
          colorIndex: i % 4,
        });
      }
    }
    world.step();
  },
  measure(world, params, step) {
    const rayY = num(params, "rayElevationY", 1.2);
    const radius = num(params, "queryRadius", 1.8);
    const rayOrigin: [number, number, number] = [-6.5, rayY, 0];
    const rayEnd: [number, number, number] = [6.5, rayY, 0];

    const hit = world.raycast(
      rayOrigin[0],
      rayOrigin[1],
      rayOrigin[2],
      rayEnd[0],
      rayEnd[1],
      rayEnd[2],
    );

    let rayHitBodyId = -1;
    let rayHitDistanceM = -1;
    let hitPoint: [number, number, number] | undefined;
    if (hit) {
      rayHitBodyId = hit.body.id ?? -1;
      rayHitDistanceM = Math.hypot(
        hit.x - rayOrigin[0],
        hit.y - rayOrigin[1],
        hit.z - rayOrigin[2],
      );
      hitPoint = [hit.x, hit.y, hit.z];
    }

    const radiusHits = world.queryRadius(0, rayY, 0, radius);
    return {
      readouts: {
        rayHitBodyId,
        rayHitDistanceM,
        radiusHitCount: radiusHits.length,
        step,
      },
      queryOverlay: {
        ray: {
          origin: rayOrigin,
          end: rayEnd,
          hitPoint,
        },
        radiusProbe: {
          center: [0, rayY, 0],
          radius,
        },
      },
    };
  },
  generateCode(params, format) {
    const rayY = num(params, "rayElevationY", 1.2);
    const radius = num(params, "queryRadius", 1.8);
    const targetCount = Math.max(
      3,
      Math.min(9, Math.round(num(params, "targetCount", 5))),
    );
    const lines = [
      'await gearbox.init({ mode: "st" });',
      "const world = gearbox.createWorld();",
      `const targetCount = ${targetCount};`,
      "for (let i = 0; i < targetCount; i++) {",
      "  const tx = (i - (targetCount - 1) * 0.5) * 1.4;",
      "  const ty = 0.8 + (i % 3) * 0.7;",
      "  world.createBody({",
      "    id: 10 + i, type: BODY_TYPES.FIXED_OBJECT,",
      "    x: tx, y: ty, z: 0, shape: SHAPES.BOX, width: 0.9, height: 0.9, depth: 0.9,",
      "  });",
      "}",
      "world.step();",
      "",
      `const hit = world.raycast(-6.5, ${fmt(rayY)}, 0, 6.5, ${fmt(rayY)}, 0);`,
      `const radHits = world.queryRadius(0, ${fmt(rayY)}, 0, ${fmt(radius)});`,
      "if (hit && !Number.isFinite(hit.fraction)) throw new Error('Invalid ray hit');",
      "if (!Array.isArray(radHits)) throw new Error('Invalid radius hits');",
      "world.destroy();",
    ];
    return format === "standalone"
      ? wrapStandaloneHtml(lines)
      : wrapNpmTs(["BODY_TYPES", "SHAPES"], lines);
  },
};

export const PLAYGROUND_PRESETS: ReadonlyArray<PlaygroundPreset> = [
  freeFallBouncePreset,
  springSuspensionPreset,
  buoyancyFloatPreset,
  spatialRaycastPreset,
];

export function getPlaygroundPreset(id: string): PlaygroundPreset | undefined {
  return PLAYGROUND_PRESETS.find((p) => p.id === id);
}
