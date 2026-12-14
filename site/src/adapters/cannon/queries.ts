import type * as CANNON_NS from "cannon-es";
import type { AdapterRaycastHit } from "../types.js";
import { worldToLocalPoint, type BodyGeomMeta } from "./bodies.js";

export class CannonSpatialQueries {
  private readonly CANNON: typeof CANNON_NS;
  private readonly world: CANNON_NS.World;
  private readonly bodiesByStableId: ReadonlyMap<number, CANNON_NS.Body>;
  private readonly stableIdByCannonId: ReadonlyMap<number, number>;
  private readonly geomMetaByStableId: ReadonlyMap<number, BodyGeomMeta>;

  constructor(
    CANNON: typeof CANNON_NS,
    world: CANNON_NS.World,
    bodiesByStableId: ReadonlyMap<number, CANNON_NS.Body>,
    stableIdByCannonId: ReadonlyMap<number, number>,
    geomMetaByStableId: ReadonlyMap<number, BodyGeomMeta>,
  ) {
    this.CANNON = CANNON;
    this.world = world;
    this.bodiesByStableId = bodiesByStableId;
    this.stableIdByCannonId = stableIdByCannonId;
    this.geomMetaByStableId = geomMetaByStableId;
  }

  raycast(
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
  ): AdapterRaycastHit | null {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-9) return null;

    const from = new this.CANNON.Vec3(x1, y1, z1);
    const to = new this.CANNON.Vec3(x2, y2, z2);
    const result = new this.CANNON.RaycastResult();
    const hit = this.world.raycastClosest(
      from,
      to,
      { skipBackfaces: false, checkCollisionResponse: false },
      result,
    );
    if (!hit || !result.hasHit || !result.body) return null;

    const stableId = this.stableIdByCannonId.get(result.body.id);
    return {
      bodyId: stableId,
      fraction: result.distance / len,
      x: result.hitPointWorld.x,
      y: result.hitPointWorld.y,
      z: result.hitPointWorld.z,
      nx: result.hitNormalWorld.x,
      ny: result.hitNormalWorld.y,
      nz: result.hitNormalWorld.z,
    };
  }

  queryAABB(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
  ): number[] {
    const hits: number[] = [];
    for (const [stableId, body] of this.bodiesByStableId.entries()) {
      if (body.aabbNeedsUpdate) body.updateAABB();
      const lo = body.aabb.lowerBound;
      const hi = body.aabb.upperBound;
      if (
        lo.x <= maxX &&
        hi.x >= minX &&
        lo.y <= maxY &&
        hi.y >= minY &&
        lo.z <= maxZ &&
        hi.z >= minZ
      ) {
        hits.push(stableId);
      }
    }
    return hits;
  }

  queryRadius(x: number, y: number, z: number, radius: number): number[] {
    const r = Math.max(0, radius);
    const minX = x - r;
    const minY = y - r;
    const minZ = z - r;
    const maxX = x + r;
    const maxY = y + r;
    const maxZ = z + r;
    const hits: number[] = [];

    for (const [stableId, body] of this.bodiesByStableId.entries()) {
      if (body.aabbNeedsUpdate) body.updateAABB();
      const lo = body.aabb.lowerBound;
      const hi = body.aabb.upperBound;
      if (
        lo.x > maxX ||
        hi.x < minX ||
        lo.y > maxY ||
        hi.y < minY ||
        lo.z > maxZ ||
        hi.z < minZ
      ) {
        continue;
      }

      const meta = this.geomMetaByStableId.get(stableId);
      if (meta?.shape === "sphere") {
        const sr = meta.radius ?? 0.5;
        const dx = body.position.x - x;
        const dy = body.position.y - y;
        const dz = body.position.z - z;
        const sumR = r + sr;
        if (dx * dx + dy * dy + dz * dz <= sumR * sumR) {
          hits.push(stableId);
        }
        continue;
      }

      if (meta?.shape === "box") {
        const s = meta.size ?? [1, 1, 1];
        const local = worldToLocalPoint(body.position, body.quaternion, [
          x,
          y,
          z,
        ]);
        const cx = Math.max(-s[0] * 0.5, Math.min(s[0] * 0.5, local.x));
        const cy = Math.max(-s[1] * 0.5, Math.min(s[1] * 0.5, local.y));
        const cz = Math.max(-s[2] * 0.5, Math.min(s[2] * 0.5, local.z));
        const dx = local.x - cx;
        const dy = local.y - cy;
        const dz = local.z - cz;
        if (dx * dx + dy * dy + dz * dz <= r * r) {
          hits.push(stableId);
        }
        continue;
      }

      if (meta?.shape === "capsule") {
        const cr = meta.radius ?? 0.5;
        const hh = meta.halfHeight ?? 0.5;
        const local = worldToLocalPoint(body.position, body.quaternion, [
          x,
          y,
          z,
        ]);
        const cy = Math.max(-hh, Math.min(hh, local.y));
        const dx = local.x;
        const dy = local.y - cy;
        const dz = local.z;
        const sumR = r + cr;
        if (dx * dx + dy * dy + dz * dz <= sumR * sumR) {
          hits.push(stableId);
        }
        continue;
      }

      // General AABB-vs-sphere closest point check
      const cx = Math.max(lo.x, Math.min(hi.x, x));
      const cy = Math.max(lo.y, Math.min(hi.y, y));
      const cz = Math.max(lo.z, Math.min(hi.z, z));
      const dx = x - cx;
      const dy = y - cy;
      const dz = z - cz;
      if (dx * dx + dy * dy + dz * dz <= r * r) {
        hits.push(stableId);
      }
    }
    return hits;
  }
}
