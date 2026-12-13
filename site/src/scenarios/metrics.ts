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
 * Computes total mechanical energy (translational KE + rotational KE + gravitational PE)
 * across all dynamic bodies in the world.
 */
export function computeMechanicalEnergy(
  world: World,
  gravityMag: number,
): number {
  let total = 0;
  const floats = world.bodyFloats;
  world.iterateBodies((b) => {
    if (b.type !== BODY_TYPES.DYNAMIC_OBJECT || b.mass <= 0) return;
    const m = b.mass;
    const keLin = 0.5 * m * (b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
    const pe = m * gravityMag * b.y;
    const wLocal = b.worldDirectionToLocal({ x: b.wx, y: b.wy, z: b.wz });
    const invIx = floats.get(b.index, BODY_INV_IX_OFFSET);
    const invIy = floats.get(b.index, BODY_INV_IY_OFFSET);
    const invIz = floats.get(b.index, BODY_INV_IZ_OFFSET);
    const ix = invIx > 1e-8 ? 1 / invIx : 0;
    const iy = invIy > 1e-8 ? 1 / invIy : 0;
    const iz = invIz > 1e-8 ? 1 / invIz : 0;
    const keRot =
      0.5 *
      (ix * wLocal.x * wLocal.x +
        iy * wLocal.y * wLocal.y +
        iz * wLocal.z * wLocal.z);
    total += keLin + keRot + pe;
  });
  return total;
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
