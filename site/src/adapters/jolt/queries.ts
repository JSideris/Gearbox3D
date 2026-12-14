import type JoltTypes from "jolt-physics/wasm-compat";
import type { AdapterRaycastHit } from "../types.js";

type JoltModule = typeof JoltTypes;

export class JoltSpatialQueries {
  private readonly Jolt: JoltModule;
  private readonly physicsSystem: JoltTypes.PhysicsSystem;
  private readonly stableIdByRawBodyId: ReadonlyMap<number, number>;

  // Reusable query filters & collectors (destroyed on destroy())
  private readonly bpFilter: JoltTypes.BroadPhaseLayerFilter;
  private readonly objFilter: JoltTypes.ObjectLayerFilter;
  private readonly bodyFilter: JoltTypes.BodyFilter;
  private readonly shapeFilter: JoltTypes.ShapeFilter;
  private readonly raySettings: JoltTypes.RayCastSettings;
  private readonly rayCollector: JoltTypes.CastRayClosestHitCollisionCollector;
  private readonly collideSettings: JoltTypes.CollideShapeSettings;
  private readonly collideCollector: JoltTypes.CollideShapeAllHitCollisionCollector;
  private readonly unitScale: JoltTypes.Vec3;
  private readonly zeroOffset: JoltTypes.RVec3;

  private destroyed = false;

  constructor(
    Jolt: JoltModule,
    physicsSystem: JoltTypes.PhysicsSystem,
    stableIdByRawBodyId: ReadonlyMap<number, number>,
  ) {
    this.Jolt = Jolt;
    this.physicsSystem = physicsSystem;
    this.stableIdByRawBodyId = stableIdByRawBodyId;

    this.bpFilter = new Jolt.BroadPhaseLayerFilter();
    this.objFilter = new Jolt.ObjectLayerFilter();
    this.bodyFilter = new Jolt.BodyFilter();
    this.shapeFilter = new Jolt.ShapeFilter();
    this.raySettings = new Jolt.RayCastSettings();
    this.rayCollector = new Jolt.CastRayClosestHitCollisionCollector();
    this.collideSettings = new Jolt.CollideShapeSettings();
    this.collideCollector = new Jolt.CollideShapeAllHitCollisionCollector();
    this.unitScale = new Jolt.Vec3(1, 1, 1);
    this.zeroOffset = new Jolt.RVec3(0, 0, 0);
  }

  raycast(
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
  ): AdapterRaycastHit | null {
    const J = this.Jolt;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const dz = z2 - z1;
    if (dx * dx + dy * dy + dz * dz < 1e-18) return null;

    const origin = new J.RVec3(x1, y1, z1);
    const dir = new J.Vec3(dx, dy, dz);
    const ray = new J.RRayCast(origin, dir);
    this.rayCollector.Reset();

    const narrow = this.physicsSystem.GetNarrowPhaseQuery();
    narrow.CastRay(
      ray,
      this.raySettings,
      this.rayCollector,
      this.bpFilter,
      this.objFilter,
      this.bodyFilter,
      this.shapeFilter,
    );

    let out: AdapterRaycastHit | null = null;
    if (this.rayCollector.HadHit()) {
      const hit = this.rayCollector.mHit;
      const fraction = hit.mFraction;
      const hx = x1 + dx * fraction;
      const hy = y1 + dy * fraction;
      const hz = z1 + dz * fraction;
      const hitBid = hit.mBodyID;
      const stableId = this.stableIdByRawBodyId.get(
        hitBid.GetIndexAndSequenceNumber(),
      );
      let nx = 0;
      let ny = 1;
      let nz = 0;
      const body = this.physicsSystem
        .GetBodyLockInterfaceNoLock()
        .TryGetBody(hitBid);
      if (body) {
        const hitPt = new J.RVec3(hx, hy, hz);
        const normal = body.GetWorldSpaceSurfaceNormal(hit.mSubShapeID2, hitPt);
        nx = normal.GetX();
        ny = normal.GetY();
        nz = normal.GetZ();
        J.destroy(hitPt);
      }
      out = {
        bodyId: stableId,
        fraction,
        x: hx,
        y: hy,
        z: hz,
        nx,
        ny,
        nz,
      };
    }

    J.destroy(ray);
    J.destroy(dir);
    J.destroy(origin);
    return out;
  }

  queryAABB(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
  ): number[] {
    const J = this.Jolt;
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const hx = Math.max(1e-4, (maxX - minX) * 0.5);
    const hy = Math.max(1e-4, (maxY - minY) * 0.5);
    const hz = Math.max(1e-4, (maxZ - minZ) * 0.5);

    const halfExtents = new J.Vec3(hx, hy, hz);
    const boxShape = new J.BoxShape(halfExtents, 0);
    const center = new J.RVec3(cx, cy, cz);
    const transform = J.RMat44.prototype.sTranslation(center);

    this.collideCollector.Reset();
    this.physicsSystem.GetNarrowPhaseQuery().CollideShape(
      boxShape,
      this.unitScale,
      transform,
      this.collideSettings,
      this.zeroOffset,
      this.collideCollector,
      this.bpFilter,
      this.objFilter,
      this.bodyFilter,
      this.shapeFilter,
    );

    const seen = new Set<number>();
    const hits = this.collideCollector.mHits;
    const count = hits.size();
    for (let i = 0; i < count; i++) {
      const h = hits.at(i);
      const id = this.stableIdByRawBodyId.get(
        h.mBodyID2.GetIndexAndSequenceNumber(),
      );
      if (id !== undefined) seen.add(id);
    }

    J.destroy(transform);
    J.destroy(center);
    J.destroy(boxShape);
    J.destroy(halfExtents);
    return Array.from(seen);
  }

  queryRadius(x: number, y: number, z: number, radius: number): number[] {
    const J = this.Jolt;
    const sphereShape = new J.SphereShape(Math.max(1e-4, radius));
    const center = new J.RVec3(x, y, z);
    const transform = J.RMat44.prototype.sTranslation(center);

    this.collideCollector.Reset();
    this.physicsSystem.GetNarrowPhaseQuery().CollideShape(
      sphereShape,
      this.unitScale,
      transform,
      this.collideSettings,
      this.zeroOffset,
      this.collideCollector,
      this.bpFilter,
      this.objFilter,
      this.bodyFilter,
      this.shapeFilter,
    );

    const seen = new Set<number>();
    const hits = this.collideCollector.mHits;
    const count = hits.size();
    for (let i = 0; i < count; i++) {
      const h = hits.at(i);
      const id = this.stableIdByRawBodyId.get(
        h.mBodyID2.GetIndexAndSequenceNumber(),
      );
      if (id !== undefined) seen.add(id);
    }

    J.destroy(transform);
    J.destroy(center);
    J.destroy(sphereShape);
    return Array.from(seen);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    const J = this.Jolt;

    J.destroy(this.bpFilter);
    J.destroy(this.objFilter);
    J.destroy(this.bodyFilter);
    J.destroy(this.shapeFilter);
    J.destroy(this.raySettings);
    J.destroy(this.rayCollector);
    J.destroy(this.collideSettings);
    J.destroy(this.collideCollector);
    J.destroy(this.unitScale);
    J.destroy(this.zeroOffset);
  }
}
