import type { Body } from "../../../typescript/src/Body.js";
import {
  BODY_INV_IX_OFFSET,
  BODY_INV_IY_OFFSET,
  BODY_INV_IZ_OFFSET,
  BODY_TYPES,
  HAS_AABB_COLLISION,
  HAS_AERODYNAMICS,
  HAS_BUOYANCY,
  HAS_PHYSICAL_COLLISION,
  IS_SLEEPING,
  SHAPES,
  WANTS_EVENTS,
} from "../../../typescript/src/constants.js";
import type {
  DiagnosticAeroVector,
  DiagnosticBuoyancyEntry,
} from "../../../typescript/src/types.js";
import type { World } from "../../../typescript/src/world.js";
import { quatToEulerDeg } from "../scenarios/metrics.js";
import type { DiagnosticSnapshot } from "./rewind-buffer.js";

export type BodyMetricQuantity =
  | "x"
  | "y"
  | "z"
  | "vx"
  | "vy"
  | "vz"
  | "speed"
  | "wx"
  | "wy"
  | "wz"
  | "angSpeed"
  | "keLin"
  | "keRot"
  | "submersionFraction";

export interface PinnedBodyMetric {
  key: string;
  bodyId: number;
  quantity: BodyMetricQuantity;
  label: string;
  unit: string;
}

export const BODY_METRIC_DEFS: Record<
  BodyMetricQuantity,
  { label: string; unit: string }
> = {
  x: { label: "pos X", unit: "m" },
  y: { label: "pos Y", unit: "m" },
  z: { label: "pos Z", unit: "m" },
  vx: { label: "vel X", unit: "m/s" },
  vy: { label: "vel Y", unit: "m/s" },
  vz: { label: "vel Z", unit: "m/s" },
  speed: { label: "speed |v|", unit: "m/s" },
  wx: { label: "angVel X", unit: "rad/s" },
  wy: { label: "angVel Y", unit: "rad/s" },
  wz: { label: "angVel Z", unit: "rad/s" },
  angSpeed: { label: "angSpeed |ω|", unit: "rad/s" },
  keLin: { label: "KE lin", unit: "J" },
  keRot: { label: "KE rot", unit: "J" },
  submersionFraction: { label: "submersion", unit: "ratio" },
};

export interface FixtureInspectionSnapshot {
  fixtureIndex: number;
  id: number | undefined;
  internalId: number;
  slotIndex: number;
  shape: number;
  shapeName: string;
  dimensions: {
    hx?: number;
    hy?: number;
    hz?: number;
    radius?: number;
    halfHeight?: number;
    shapeHandle?: number;
    normal?: [number, number, number];
  };
  localPos: [number, number, number];
  localQuat: [number, number, number, number];
  restitution: number;
  sFriction: number;
  kFriction: number;
  density: number;
  categoryBits: number;
  maskBits: number;
  isSensor: boolean;
  aabb: {
    minX: number;
    minY: number;
    minZ: number;
    maxX: number;
    maxY: number;
    maxZ: number;
  };
}

export interface JointInspectionSnapshot {
  jointId: number;
  internalId: number;
  kind:
    | "hinge"
    | "ball-socket"
    | "distance"
    | "spring"
    | "slider"
    | "gear";
  connectedBodyIds: number[];
  reactionForce: [number, number, number];
  reactionTorque: [number, number, number];
  length?: number;
  frequencyHz?: number;
  dampingRatio?: number;
  angle?: number;
  translation?: number;
  ratio?: number;
}

export interface BodyContactDiagnosticSummary {
  partnerBodyId: number;
  pointCount: number;
  maxDepth: number;
  totalNormalImpulse: number;
  maxNormalImpulse: number;
}

export interface BodyInspectionSnapshot {
  id: number | undefined;
  stableId: number;
  internalId: number;
  slotIndex: number;
  type: "dynamic" | "fixed" | "kinematic";
  isSleeping: boolean;
  canSleep: boolean;
  sleepTimeRequired: number;
  flags: {
    raw: number;
    hasAabbCollision: boolean;
    hasPhysicalCollision: boolean;
    isSleeping: boolean;
    hasBuoyancy: boolean;
    hasAerodynamics: boolean;
    wantsEvents: boolean;
  };
  position: [number, number, number];
  quaternion: [number, number, number, number];
  eulerDeg: [number, number, number];
  linearVelocity: [number, number, number];
  speed: number;
  angularVelocity: [number, number, number];
  angularSpeed: number;
  mass: number;
  invMass: number;
  localInertia: [number, number, number];
  gScale: number;
  linearDamping: number;
  angularDamping: number;
  keLinJ: number;
  keRotJ: number;
  force: [number, number, number];
  torque: [number, number, number];
  impulse: [number, number, number];
  angularImpulse: [number, number, number];
  fixtures: FixtureInspectionSnapshot[];
  contacts: {
    inContact: boolean;
    partnerBodyIds: number[];
  };
  joints: JointInspectionSnapshot[];
  submersion: {
    volume: number;
    fraction: number;
    center: [number, number, number];
  } | null;
  islandId?: number | null;
  contactManifolds?: BodyContactDiagnosticSummary[];
  buoyancyForces?: DiagnosticBuoyancyEntry | null;
  aeroVectors?: DiagnosticAeroVector[];
}

const SHAPE_NAMES: Record<number, string> = {
  [SHAPES.POINT]: "point",
  [SHAPES.SPHERE]: "sphere",
  [SHAPES.BOX]: "box",
  [SHAPES.CAPSULE]: "capsule",
  [SHAPES.CYLINDER]: "cylinder",
  [SHAPES.PLANE]: "plane",
  [SHAPES.CONVEX_HULL]: "convexHull",
  [SHAPES.TRIANGLE_MESH]: "triangleMesh",
  [SHAPES.HEIGHTFIELD]: "heightfield",
};

/**
 * Resolves a body by its stable external ID first, falling back to internalId
 * only when no external ID matched. Never caches Body references or SoA slot indices.
 */
export function resolveBodyByStableId(
  world: World,
  stableId: number,
): Body | undefined {
  const byExt = world.getBodyById(stableId);
  if (byExt) return byExt;
  return world.bodiesByInternalId[stableId];
}

function getBodyTypeName(type: number): "dynamic" | "fixed" | "kinematic" {
  if (type === BODY_TYPES.FIXED_OBJECT) return "fixed";
  if (type === BODY_TYPES.KINEMATIC_OBJECT) return "kinematic";
  return "dynamic";
}

function computeBodyInertiaAndKe(world: World, body: Body) {
  const floats = world.bodyFloats;
  const invIx = floats.get(body.index, BODY_INV_IX_OFFSET);
  const invIy = floats.get(body.index, BODY_INV_IY_OFFSET);
  const invIz = floats.get(body.index, BODY_INV_IZ_OFFSET);
  const ix = invIx > 1e-8 ? 1 / invIx : 0;
  const iy = invIy > 1e-8 ? 1 / invIy : 0;
  const iz = invIz > 1e-8 ? 1 / invIz : 0;

  const isDyn = body.type === BODY_TYPES.DYNAMIC_OBJECT && body.mass > 0;
  const keLinJ = isDyn
    ? 0.5 *
      body.mass *
      (body.vx * body.vx + body.vy * body.vy + body.vz * body.vz)
    : 0;
  let keRotJ = 0;
  if (isDyn) {
    const wLocal = body.worldDirectionToLocal({
      x: body.wx,
      y: body.wy,
      z: body.wz,
    });
    keRotJ =
      0.5 *
      (ix * wLocal.x * wLocal.x +
        iy * wLocal.y * wLocal.y +
        iz * wLocal.z * wLocal.z);
  }
  return {
    localInertia: [ix, iy, iz] as [number, number, number],
    keLinJ,
    keRotJ,
  };
}

/**
 * Produces a swap-and-pop-safe snapshot of a body resolved freshly from stableId.
 * Returns null if the body no longer exists in the world.
 */
export function inspectBody(
  world: World,
  stableId: number,
  activeContacts?: ReadonlyMap<number, number[]>,
  diagnosticsSnapshot?: DiagnosticSnapshot | null,
): BodyInspectionSnapshot | null {
  const body = resolveBodyByStableId(world, stableId);
  if (!body) return null;

  const rawFlags = body.flags;
  const { localInertia, keLinJ, keRotJ } = computeBodyInertiaAndKe(world, body);
  const speed = Math.hypot(body.vx, body.vy, body.vz);
  const angularSpeed = Math.hypot(body.wx, body.wy, body.wz);

  const fixtures: FixtureInspectionSnapshot[] = body.fixtures.map((f, idx) => {
    const dimensions: FixtureInspectionSnapshot["dimensions"] = {};
    switch (f.shape) {
      case SHAPES.BOX:
        dimensions.hx = f.hx;
        dimensions.hy = f.hy;
        dimensions.hz = f.hz;
        break;
      case SHAPES.SPHERE:
        dimensions.radius = f.radius;
        break;
      case SHAPES.CAPSULE:
      case SHAPES.CYLINDER:
        dimensions.radius = f.radius;
        dimensions.halfHeight = f.halfHeight;
        break;
      case SHAPES.PLANE:
        dimensions.normal = [f.nx, f.ny, f.nz];
        break;
      case SHAPES.CONVEX_HULL:
      case SHAPES.TRIANGLE_MESH:
      case SHAPES.HEIGHTFIELD:
        dimensions.shapeHandle = f.shapeHandle;
        break;
      default:
        break;
    }

    return {
      fixtureIndex: idx,
      id: f.id,
      internalId: f.internalId,
      slotIndex: f.index,
      shape: f.shape,
      shapeName: SHAPE_NAMES[f.shape] ?? `shape(${f.shape})`,
      dimensions,
      localPos: [f.localX, f.localY, f.localZ],
      localQuat: [f.localQx, f.localQy, f.localQz, f.localQw],
      restitution: f.restitution,
      sFriction: f.sFriction,
      kFriction: f.kFriction,
      density: f.density,
      categoryBits: f.categoryBits,
      maskBits: f.maskBits,
      isSensor: f.isSensor,
      aabb: f.aabb,
    };
  });

  const joints: JointInspectionSnapshot[] = body.joints.map((j) => {
    const rf = j.getReactionForce();
    const rt = j.getReactionTorque();
    const connectedBodyIds = j
      .getConnectedBodies()
      .map((cb) => cb.id ?? cb.internalId);

    const base = {
      jointId: j.id ?? j.internalId,
      internalId: j.internalId,
      connectedBodyIds,
      reactionForce: [rf.x, rf.y, rf.z] as [number, number, number],
      reactionTorque: [rt.x, rt.y, rt.z] as [number, number, number],
    };

    const anyJ = j as any;
    if ("frequencyHz" in anyJ && "dampingRatio" in anyJ) {
      return {
        ...base,
        kind: "spring" as const,
        length: anyJ.length,
        frequencyHz: anyJ.frequencyHz,
        dampingRatio: anyJ.dampingRatio,
      };
    }
    if ("length" in anyJ) {
      return {
        ...base,
        kind: "distance" as const,
        length: anyJ.length,
      };
    }
    if (typeof anyJ.getJointAngle === "function") {
      return {
        ...base,
        kind: "hinge" as const,
        angle: anyJ.getJointAngle(),
      };
    }
    if (typeof anyJ.getJointTranslation === "function") {
      return {
        ...base,
        kind: "slider" as const,
        translation: anyJ.getJointTranslation(),
      };
    }
    if ("ratio" in anyJ || ("joint1" in anyJ && "joint2" in anyJ)) {
      return {
        ...base,
        kind: "gear" as const,
        ratio: anyJ.ratio,
      };
    }
    return {
      ...base,
      kind: "ball-socket" as const,
    };
  });

  let submersion: BodyInspectionSnapshot["submersion"] = null;
  if ((rawFlags & HAS_BUOYANCY) !== 0 && world.waterPlane) {
    const sub = body.submersion;
    submersion = {
      volume: sub.volume,
      fraction: sub.fraction,
      center: sub.center
        ? [sub.center.x, sub.center.y, sub.center.z]
        : [body.x, body.y, body.z],
    };
  }

  const keyId = body.id ?? body.internalId;
  const partnerBodyIds = activeContacts?.get(keyId)?.slice() ?? [];

  const snapshot: BodyInspectionSnapshot = {
    id: body.id,
    stableId: keyId,
    internalId: body.internalId,
    slotIndex: body.index,
    type: getBodyTypeName(body.type),
    isSleeping: body.isSleeping,
    canSleep: body.canSleep,
    sleepTimeRequired: body.sleepTimeRequired,
    flags: {
      raw: rawFlags,
      hasAabbCollision: (rawFlags & HAS_AABB_COLLISION) !== 0,
      hasPhysicalCollision: (rawFlags & HAS_PHYSICAL_COLLISION) !== 0,
      isSleeping: (rawFlags & IS_SLEEPING) !== 0,
      hasBuoyancy: (rawFlags & HAS_BUOYANCY) !== 0,
      hasAerodynamics: (rawFlags & HAS_AERODYNAMICS) !== 0,
      wantsEvents: (rawFlags & WANTS_EVENTS) !== 0,
    },
    position: [body.x, body.y, body.z],
    quaternion: [body.qx, body.qy, body.qz, body.qw],
    eulerDeg: quatToEulerDeg(body.qx, body.qy, body.qz, body.qw),
    linearVelocity: [body.vx, body.vy, body.vz],
    speed,
    angularVelocity: [body.wx, body.wy, body.wz],
    angularSpeed,
    mass: body.mass,
    invMass: body.invMass,
    localInertia,
    gScale: body.gScale,
    linearDamping: body.linearDamping,
    angularDamping: body.angularDamping,
    keLinJ,
    keRotJ,
    force: [body.fx, body.fy, body.fz],
    torque: [body.tx, body.ty, body.tz],
    impulse: [body.ix, body.iy, body.iz],
    angularImpulse: [body.iax, body.iay, body.iaz],
    fixtures,
    contacts: {
      inContact: (rawFlags & HAS_PHYSICAL_COLLISION) !== 0,
      partnerBodyIds,
    },
    joints,
    submersion,
  };

  if (world.getDiagnosticsEnabled()) {
    const islands = diagnosticsSnapshot?.islands ?? world.getDiagnosticIslands();
    const islEntry = islands.find((e) => e.bodyId === keyId);
    snapshot.islandId =
      islEntry && islEntry.islandIndex >= 0 ? islEntry.islandIndex : null;

    const contacts =
      diagnosticsSnapshot?.contacts ?? world.getDiagnosticContacts();
    const byPartner = new Map<number, BodyContactDiagnosticSummary>();
    for (let i = 0; i < contacts.length; i++) {
      const c = contacts[i];
      if (c.bodyIdA !== keyId && c.bodyIdB !== keyId) continue;
      const partner = c.bodyIdA === keyId ? c.bodyIdB : c.bodyIdA;
      let agg = byPartner.get(partner);
      if (!agg) {
        agg = {
          partnerBodyId: partner,
          pointCount: 0,
          maxDepth: 0,
          totalNormalImpulse: 0,
          maxNormalImpulse: 0,
        };
        byPartner.set(partner, agg);
      }
      agg.pointCount += 1;
      if (c.depth > agg.maxDepth) agg.maxDepth = c.depth;
      agg.totalNormalImpulse += c.normalImpulse;
      if (c.normalImpulse > agg.maxNormalImpulse) {
        agg.maxNormalImpulse = c.normalImpulse;
      }
    }
    snapshot.contactManifolds = Array.from(byPartner.values()).sort(
      (a, b) => a.partnerBodyId - b.partnerBodyId,
    );

    const buoyancy =
      diagnosticsSnapshot?.buoyancy ?? world.getDiagnosticBuoyancy();
    snapshot.buoyancyForces =
      buoyancy.find((bEntry) => bEntry.bodyId === keyId) ?? null;

    const aero =
      diagnosticsSnapshot?.aerodynamics ?? world.getDiagnosticAerodynamics();
    snapshot.aeroVectors = aero.filter((aEntry) => aEntry.bodyId === keyId);
  }

  return snapshot;
}

/**
 * Samples a single pinned body metric. Returns NaN if the body was removed.
 */
export function sampleBodyMetric(
  world: World,
  bodyId: number,
  quantity: BodyMetricQuantity,
): number {
  const body = resolveBodyByStableId(world, bodyId);
  if (!body) return Number.NaN;

  switch (quantity) {
    case "x":
      return body.x;
    case "y":
      return body.y;
    case "z":
      return body.z;
    case "vx":
      return body.vx;
    case "vy":
      return body.vy;
    case "vz":
      return body.vz;
    case "speed":
      return Math.hypot(body.vx, body.vy, body.vz);
    case "wx":
      return body.wx;
    case "wy":
      return body.wy;
    case "wz":
      return body.wz;
    case "angSpeed":
      return Math.hypot(body.wx, body.wy, body.wz);
    case "keLin":
      return computeBodyInertiaAndKe(world, body).keLinJ;
    case "keRot":
      return computeBodyInertiaAndKe(world, body).keRotJ;
    case "submersionFraction":
      if ((body.flags & HAS_BUOYANCY) !== 0 && world.waterPlane) {
        return body.submersion.fraction;
      }
      return 0;
  }
}
