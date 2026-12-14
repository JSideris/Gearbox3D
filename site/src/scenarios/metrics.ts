import {
  BODY_INV_IX_OFFSET,
  BODY_INV_IY_OFFSET,
  BODY_INV_IZ_OFFSET,
  BODY_TYPES,
} from "../../../typescript/src/constants.js";
import type { World } from "../../../typescript/src/world.js";
import type { InvariantResult } from "./types.js";

/**
 * Pure-TS XYZ Euler-to-quaternion conversion matching Three.js's default
 * Quaternion.setFromEuler(new Euler(rx, ry, rz, "XYZ")).
 */
export function eulerXYZToQuat(
  rx: number,
  ry: number,
  rz: number,
): [number, number, number, number] {
  const c1 = Math.cos(rx * 0.5);
  const c2 = Math.cos(ry * 0.5);
  const c3 = Math.cos(rz * 0.5);
  const s1 = Math.sin(rx * 0.5);
  const s2 = Math.sin(ry * 0.5);
  const s3 = Math.sin(rz * 0.5);
  const qx = s1 * c2 * c3 + c1 * s2 * s3;
  const qy = c1 * s2 * c3 - s1 * c2 * s3;
  const qz = c1 * c2 * s3 + s1 * s2 * c3;
  const qw = c1 * c2 * c3 - s1 * s2 * s3;
  const len = Math.hypot(qx, qy, qz, qw) || 1;
  return [qx / len, qy / len, qz / len, qw / len];
}

/**
 * Unit quaternion from axis (ax, ay, az) and angle in radians.
 */
export function quatFromAxisAngle(
  ax: number,
  ay: number,
  az: number,
  rad: number,
): [number, number, number, number] {
  const len = Math.hypot(ax, ay, az) || 1;
  const half = rad * 0.5;
  const s = Math.sin(half) / len;
  return [ax * s, ay * s, az * s, Math.cos(half)];
}

/**
 * Hamilton quaternion multiplication (a * b), normalized.
 */
export function quatMultiply(
  a: [number, number, number, number],
  b: [number, number, number, number],
): [number, number, number, number] {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  const x = aw * bx + ax * bw + ay * bz - az * by;
  const y = aw * by - ax * bz + ay * bw + az * bx;
  const z = aw * bz + ax * by - ay * bx + az * bw;
  const w = aw * bw - ax * bx - ay * by - az * bz;
  const len = Math.hypot(x, y, z, w) || 1;
  return [x / len, y / len, z / len, w / len];
}

/**
 * Intrinsic ZYX / extrinsic XYZ quaternion composition (qz * qy * qx) matching
 * cpp/tests/phase_b_solver_krb_inertia_tests.cpp::eulerXYZ.
 */
export function cppEulerXYZToQuat(
  rx: number,
  ry: number,
  rz: number,
): [number, number, number, number] {
  const qx = quatFromAxisAngle(1, 0, 0, rx);
  const qy = quatFromAxisAngle(0, 1, 0, ry);
  const qz = quatFromAxisAngle(0, 0, 1, rz);
  return quatMultiply(quatMultiply(qz, qy), qx);
}

/**
 * Converts a unit quaternion into intrinsic ZYX (roll X, pitch Y, yaw Z) Euler angles in degrees.
 */
export function quatToEulerDeg(
  qx: number,
  qy: number,
  qz: number,
  qw: number,
): [number, number, number] {
  const radToDeg = 180 / Math.PI;
  // Roll (X)
  const sinrCosp = 2 * (qw * qx + qy * qz);
  const cosrCosp = 1 - 2 * (qx * qx + qy * qy);
  const rx = Math.atan2(sinrCosp, cosrCosp);

  // Pitch (Y)
  const sinp = 2 * (qw * qy - qz * qx);
  const ry =
    Math.abs(sinp) >= 1
      ? Math.sign(sinp) * (Math.PI / 2)
      : Math.asin(sinp);

  // Yaw (Z)
  const sinyCosp = 2 * (qw * qz + qx * qy);
  const cosyCosp = 1 - 2 * (qy * qy + qz * qz);
  const rz = Math.atan2(sinyCosp, cosyCosp);

  return [rx * radToDeg, ry * radToDeg, rz * radToDeg];
}

/**
 * Generates 6 vertices for a regular octahedron of given radius/scale.
 */
export function createOctahedronVertices(scale = 0.75): number[] {
  return [
    scale,
    0,
    0,
    -scale,
    0,
    0,
    0,
    scale,
    0,
    0,
    -scale,
    0,
    0,
    0,
    scale,
    0,
    0,
    -scale,
  ];
}

export interface EnergyBreakdown {
  keLinJ: number;
  keRotJ: number;
  peJ: number;
  totalEnergyJ: number;
}

/**
 * Computes translational KE, rotational KE, gravitational PE, and total mechanical energy
 * across all dynamic bodies in the world.
 */
export function computeEnergyBreakdown(
  world: World,
  gravityMag: number,
): EnergyBreakdown {
  let keLinJ = 0;
  let keRotJ = 0;
  let peJ = 0;
  const floats = world.bodyFloats;
  world.iterateBodies((b) => {
    if (b.type !== BODY_TYPES.DYNAMIC_OBJECT || b.mass <= 0) return;
    const m = b.mass;
    keLinJ += 0.5 * m * (b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
    peJ += m * gravityMag * b.gScale * b.y;
    const wLocal = b.worldDirectionToLocal({ x: b.wx, y: b.wy, z: b.wz });
    const invIx = floats.get(b.index, BODY_INV_IX_OFFSET);
    const invIy = floats.get(b.index, BODY_INV_IY_OFFSET);
    const invIz = floats.get(b.index, BODY_INV_IZ_OFFSET);
    const ix = invIx > 1e-8 ? 1 / invIx : 0;
    const iy = invIy > 1e-8 ? 1 / invIy : 0;
    const iz = invIz > 1e-8 ? 1 / invIz : 0;
    keRotJ +=
      0.5 *
      (ix * wLocal.x * wLocal.x +
        iy * wLocal.y * wLocal.y +
        iz * wLocal.z * wLocal.z);
  });
  return {
    keLinJ,
    keRotJ,
    peJ,
    totalEnergyJ: keLinJ + keRotJ + peJ,
  };
}

/**
 * Computes total mechanical energy (translational KE + rotational KE + gravitational PE)
 * across all dynamic bodies in the world.
 */
export function computeMechanicalEnergy(
  world: World,
  gravityMag: number,
): number {
  return computeEnergyBreakdown(world, gravityMag).totalEnergyJ;
}

/**
 * Verifies every body's pose and velocity values are finite (no NaN or Infinity).
 */
export function checkAllBodiesFinite(
  world: World,
  step: number,
): InvariantResult {
  let nonFiniteCount = 0;
  let failingBodyId: number | undefined;

  world.iterateBodies((b) => {
    const ok =
      Number.isFinite(b.x) &&
      Number.isFinite(b.y) &&
      Number.isFinite(b.z) &&
      Number.isFinite(b.qx) &&
      Number.isFinite(b.qy) &&
      Number.isFinite(b.qz) &&
      Number.isFinite(b.qw) &&
      Number.isFinite(b.vx) &&
      Number.isFinite(b.vy) &&
      Number.isFinite(b.vz) &&
      Number.isFinite(b.wx) &&
      Number.isFinite(b.wy) &&
      Number.isFinite(b.wz);
    if (!ok) {
      nonFiniteCount++;
      if (failingBodyId === undefined) failingBodyId = b.id;
    }
  });

  return {
    id: "finite-state",
    label: "All body states finite",
    passed: nonFiniteCount === 0,
    step,
    observed: nonFiniteCount,
    expected: "0 non-finite bodies",
    bodyId: failingBodyId,
    message:
      nonFiniteCount === 0
        ? "All body positions, orientations, and velocities are finite."
        : `${nonFiniteCount} body(ies) produced non-finite state.`,
  };
}
