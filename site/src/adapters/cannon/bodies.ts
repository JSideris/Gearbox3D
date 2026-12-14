import type * as CANNON_NS from "cannon-es";
import type { AdapterBodyConfig, CombineRule } from "../types.js";

export interface BodyGeomMeta {
  shape: AdapterBodyConfig["shape"];
  radius?: number;
  halfHeight?: number;
  size?: [number, number, number];
}

export interface CannonMaterialEntry {
  mat: CANNON_NS.Material;
  friction: number;
  restitution: number;
}

export interface CannonBodyContext {
  readonly CANNON: typeof CANNON_NS;
  readonly world: CANNON_NS.World;
  readonly defaultAllowSleeping: boolean;
  readonly defaultLinearDamping: number;
  readonly defaultAngularDamping: number;
  readonly frictionCombineRule: CombineRule;
  readonly restitutionCombineRule: CombineRule;
  readonly useEngineDefaults: boolean;
  readonly bodiesByStableId: Map<number, CANNON_NS.Body>;
  readonly stableIdByCannonId: Map<number, number>;
  readonly geomMetaByStableId: Map<number, BodyGeomMeta>;
  readonly dynamicBodyIds: Set<number>;
  readonly materialCache: Map<string, CannonMaterialEntry>;
  addDifferenceOnce(note: string): void;
}

function combineCoefficients(
  a: number,
  b: number,
  rule: CombineRule,
): number {
  switch (rule) {
    case "min":
      return Math.min(a, b);
    case "max":
      return Math.max(a, b);
    case "multiply":
      return Math.sqrt(Math.max(0, a * b));
    case "average":
    default:
      return (a + b) * 0.5;
  }
}

export function worldToLocalPoint(
  bodyPos: { x: number; y: number; z: number },
  bodyQuat: { x: number; y: number; z: number; w: number },
  wp: [number, number, number],
): { x: number; y: number; z: number } {
  const dx = wp[0] - bodyPos.x;
  const dy = wp[1] - bodyPos.y;
  const dz = wp[2] - bodyPos.z;
  const qx = -bodyQuat.x;
  const qy = -bodyQuat.y;
  const qz = -bodyQuat.z;
  const qw = bodyQuat.w;
  const tx = 2 * (qy * dz - qz * dy);
  const ty = 2 * (qz * dx - qx * dz);
  const tz = 2 * (qx * dy - qy * dx);
  return {
    x: dx + qw * tx + (qy * tz - qz * ty),
    y: dy + qw * ty + (qz * tx - qx * tz),
    z: dz + qw * tz + (qx * ty - qy * tx),
  };
}

export function worldToLocalDir(
  bodyQuat: { x: number; y: number; z: number; w: number },
  wd: [number, number, number],
): { x: number; y: number; z: number } {
  return worldToLocalPoint({ x: 0, y: 0, z: 0 }, bodyQuat, wd);
}

/**
 * Build outward-oriented triangular faces for a convex point cloud.
 * Deduplicates nearly-identical vertices and merges coplanar triangles cleanly.
 */
function buildConvexHullFaces(
  pts: Array<[number, number, number]>,
): { vertices: Array<[number, number, number]>; faces: number[][] } {
  const unique: Array<[number, number, number]> = [];
  for (const p of pts) {
    let dup = false;
    for (const q of unique) {
      if (
        Math.abs(p[0] - q[0]) < 1e-5 &&
        Math.abs(p[1] - q[1]) < 1e-5 &&
        Math.abs(p[2] - q[2]) < 1e-5
      ) {
        dup = true;
        break;
      }
    }
    if (!dup) unique.push(p);
  }

  const n = unique.length;
  if (n < 4) {
    return { vertices: unique, faces: [] };
  }

  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const p of unique) {
    cx += p[0];
    cy += p[1];
    cz += p[2];
  }
  cx /= n;
  cy /= n;
  cz /= n;

  const planes: Array<{
    nx: number;
    ny: number;
    nz: number;
    d: number;
    indices: number[];
  }> = [];

  for (let i = 0; i < n; i++) {
    const a = unique[i];
    for (let j = i + 1; j < n; j++) {
      const b = unique[j];
      const abx = b[0] - a[0];
      const aby = b[1] - a[1];
      const abz = b[2] - a[2];
      for (let k = j + 1; k < n; k++) {
        const c = unique[k];
        const acx = c[0] - a[0];
        const acy = c[1] - a[1];
        const acz = c[2] - a[2];
        let nx = aby * acz - abz * acy;
        let ny = abz * acx - abx * acz;
        let nz = abx * acy - aby * acx;
        const len = Math.hypot(nx, ny, nz);
        if (len < 1e-7) continue;
        nx /= len;
        ny /= len;
        nz /= len;

        // Orient outward away from interior centroid
        const dotC = nx * (cx - a[0]) + ny * (cy - a[1]) + nz * (cz - a[2]);
        if (dotC > 0) {
          nx = -nx;
          ny = -ny;
          nz = -nz;
        }
        const d = nx * a[0] + ny * a[1] + nz * a[2];

        let allInside = true;
        for (let m = 0; m < n; m++) {
          const p = unique[m];
          const dist = nx * p[0] + ny * p[1] + nz * p[2] - d;
          if (dist > 1e-4) {
            allInside = false;
            break;
          }
        }
        if (!allInside) continue;

        // Deduplicate coplanar plane
        let exists = false;
        for (const pl of planes) {
          if (
            pl.nx * nx + pl.ny * ny + pl.nz * nz > 0.9995 &&
            Math.abs(pl.d - d) < 1e-3
          ) {
            exists = true;
            break;
          }
        }
        if (exists) continue;

        // Collect all coplanar vertices on this face and sort CCW around normal
        const coplanar: number[] = [];
        for (let m = 0; m < n; m++) {
          const p = unique[m];
          if (Math.abs(nx * p[0] + ny * p[1] + nz * p[2] - d) <= 1e-4) {
            coplanar.push(m);
          }
        }
        if (coplanar.length < 3) continue;

        // Face center
        let fcx = 0;
        let fcy = 0;
        let fcz = 0;
        for (const idx of coplanar) {
          fcx += unique[idx][0];
          fcy += unique[idx][1];
          fcz += unique[idx][2];
        }
        fcx /= coplanar.length;
        fcy /= coplanar.length;
        fcz /= coplanar.length;

        // Orthonormal basis (u, v) in face plane
        const ref: [number, number, number] =
          Math.abs(nx) < 0.9 ? [1, 0, 0] : [0, 1, 0];
        let ux = ref[1] * nz - ref[2] * ny;
        let uy = ref[2] * nx - ref[0] * nz;
        let uz = ref[0] * ny - ref[1] * nx;
        const uLen = Math.hypot(ux, uy, uz) || 1;
        ux /= uLen;
        uy /= uLen;
        uz /= uLen;
        const vx = ny * uz - nz * uy;
        const vy = nz * ux - nx * uz;
        const vz = nx * uy - ny * ux;

        coplanar.sort((ia, ib) => {
          const pa = unique[ia];
          const pb = unique[ib];
          const angA = Math.atan2(
            (pa[0] - fcx) * vx + (pa[1] - fcy) * vy + (pa[2] - fcz) * vz,
            (pa[0] - fcx) * ux + (pa[1] - fcy) * uy + (pa[2] - fcz) * uz,
          );
          const angB = Math.atan2(
            (pb[0] - fcx) * vx + (pb[1] - fcy) * vy + (pb[2] - fcz) * vz,
            (pb[0] - fcx) * ux + (pb[1] - fcy) * uy + (pb[2] - fcz) * uz,
          );
          return angA - angB;
        });

        planes.push({ nx, ny, nz, d, indices: coplanar });
      }
    }
  }

  return {
    vertices: unique,
    faces: planes.map((p) => p.indices),
  };
}

function getOrCreateMaterial(
  ctx: CannonBodyContext,
  friction: number,
  restitution: number,
  fRuleOverride?: CombineRule,
  rRuleOverride?: CombineRule,
): CANNON_NS.Material {
  const f = Math.max(0, friction);
  const e = Math.max(0, restitution);
  const key = `${f.toFixed(4)}|${e.toFixed(4)}`;
  const existing = ctx.materialCache.get(key);
  if (existing) return existing.mat;

  const mat = new ctx.CANNON.Material({
    friction: f,
    restitution: e,
  });
  const entry: CannonMaterialEntry = { mat, friction: f, restitution: e };
  const fRule = fRuleOverride ?? ctx.frictionCombineRule;
  const rRule = rRuleOverride ?? ctx.restitutionCombineRule;

  // Register self-contact material + pair contact materials with all existing cached materials
  const allEntries = [...ctx.materialCache.values(), entry];
  for (const other of allEntries) {
    const cm = new ctx.CANNON.ContactMaterial(mat, other.mat, {
      friction: combineCoefficients(f, other.friction, fRule),
      restitution: combineCoefficients(e, other.restitution, rRule),
      contactEquationStiffness: 1e7,
      contactEquationRelaxation: 3,
      frictionEquationStiffness: 1e7,
      frictionEquationRelaxation: 3,
    });
    ctx.world.addContactMaterial(cm);
  }

  ctx.materialCache.set(key, entry);
  return mat;
}

export function createCannonBody(
  ctx: CannonBodyContext,
  config: AdapterBodyConfig,
): number {
  const C = ctx.CANNON;
  const pos = config.position ?? [0, 0, 0];
  const quat = config.quaternion ?? [0, 0, 0, 1];

  if (
    config.sFriction !== undefined &&
    config.kFriction !== undefined &&
    Math.abs(config.sFriction - config.kFriction) > 1e-6
  ) {
    ctx.addDifferenceOnce(
      `Cannon-es uses a single isotropic friction coefficient; used kFriction (${config.kFriction}) rather than distinct sFriction (${config.sFriction}).`,
    );
  }

  const friction =
    config.kFriction ?? config.sFriction ?? config.friction ?? 0.3;
  const restitution = config.restitution ?? 0.0;
  const mat =
    ctx.useEngineDefaults &&
    config.friction === undefined &&
    config.sFriction === undefined &&
    config.kFriction === undefined &&
    config.restitution === undefined
      ? ctx.world.defaultMaterial
      : getOrCreateMaterial(
          ctx,
          friction,
          restitution,
          config.frictionCombineRule,
          config.restitutionCombineRule,
        );

  const bodyType =
    config.type === "fixed"
      ? C.Body.STATIC
      : config.type === "kinematic"
        ? C.Body.KINEMATIC
        : C.Body.DYNAMIC;

  // Build shape(s) & compute volume for density fallback
  let primaryShape: CANNON_NS.Shape | null = null;
  let primaryOffset: CANNON_NS.Vec3 | undefined;
  let primaryOrientation: CANNON_NS.Quaternion | undefined;
  const extraShapes: Array<{
    shape: CANNON_NS.Shape;
    offset?: CANNON_NS.Vec3;
    orientation?: CANNON_NS.Quaternion;
  }> = [];
  let volume = 1.0;

  switch (config.shape) {
    case "box": {
      const s = config.size ?? [1, 1, 1];
      primaryShape = new C.Box(
        new C.Vec3(s[0] * 0.5, s[1] * 0.5, s[2] * 0.5),
      );
      volume = Math.max(1e-6, s[0] * s[1] * s[2]);
      break;
    }
    case "sphere": {
      const r = config.radius ?? 0.5;
      primaryShape = new C.Sphere(r);
      volume = (4 / 3) * Math.PI * r * r * r;
      break;
    }
    case "plane": {
      primaryShape = new C.Plane();
      const n = config.normal ?? [0, 1, 0];
      const len = Math.hypot(n[0], n[1], n[2]) || 1;
      const targetN = new C.Vec3(n[0] / len, n[1] / len, n[2] / len);
      const qAlign = new C.Quaternion();
      qAlign.setFromVectors(new C.Vec3(0, 0, 1), targetN);
      primaryOrientation = qAlign;
      volume = 1.0;
      break;
    }
    case "cylinder": {
      const r = config.radius ?? 0.5;
      const hh = config.halfHeight ?? 0.5;
      primaryShape = new C.Cylinder(r, r, hh * 2, 16);
      volume = Math.PI * r * r * (hh * 2);
      break;
    }
    case "capsule": {
      const r = config.radius ?? 0.5;
      const hh = config.halfHeight ?? 0.5;
      primaryShape = new C.Cylinder(r, r, hh * 2, 12);
      extraShapes.push({
        shape: new C.Sphere(r),
        offset: new C.Vec3(0, hh, 0),
      });
      extraShapes.push({
        shape: new C.Sphere(r),
        offset: new C.Vec3(0, -hh, 0),
      });
      volume = Math.PI * r * r * (hh * 2) + (4 / 3) * Math.PI * r * r * r;
      ctx.addDifferenceOnce(
        "Cannon-es has no native Capsule shape; capsule translated to compound Cylinder + 2 end-cap Spheres.",
      );
      break;
    }
    case "convex-hull": {
      const rawVerts = config.vertices ?? [];
      const pts: Array<[number, number, number]> = [];
      for (let i = 0; i + 2 < rawVerts.length; i += 3) {
        pts.push([rawVerts[i], rawVerts[i + 1], rawVerts[i + 2]]);
      }
      let hullVerts: CANNON_NS.Vec3[];
      let faces: number[][];
      if (config.indices && config.indices.length >= 3) {
        hullVerts = pts.map((p) => new C.Vec3(p[0], p[1], p[2]));
        faces = [];
        for (let i = 0; i + 2 < config.indices.length; i += 3) {
          faces.push([
            config.indices[i],
            config.indices[i + 1],
            config.indices[i + 2],
          ]);
        }
      } else {
        const built = buildConvexHullFaces(pts);
        hullVerts = built.vertices.map((p) => new C.Vec3(p[0], p[1], p[2]));
        faces = built.faces;
      }
      const cp = new C.ConvexPolyhedron({
        vertices: hullVerts,
        faces,
      });
      primaryShape = cp;
      volume = Math.max(1e-4, cp.volume() || 0.5);
      break;
    }
    case "triangle-mesh": {
      const rawVerts = Array.from(config.vertices ?? []);
      const rawIdxs = Array.from(config.indices ?? []);
      primaryShape = new C.Trimesh(rawVerts, rawIdxs);
      volume = 1.0;
      break;
    }
    case "heightfield": {
      const rows = Math.max(2, config.rows ?? 2);
      const cols = Math.max(2, config.cols ?? 2);
      const cellX = config.cellSizeX ?? 1;
      const cellZ = config.cellSizeZ ?? cellX;
      const heights = config.heights ?? [];
      if (Math.abs(cellX - cellZ) > 1e-5) {
        ctx.addDifferenceOnce(
          `Cannon-es Heightfield uses uniform elementSize=${cellX}; cellSizeZ=${cellZ} mapped to ${cellX}.`,
        );
      }
      const matrix: number[][] = [];
      for (let c = 0; c < cols; c++) {
        const colArr: number[] = [];
        for (let yi = 0; yi < rows; yi++) {
          const r = rows - 1 - yi;
          colArr.push(heights[r * cols + c] ?? 0);
        }
        matrix.push(colArr);
      }
      primaryShape = new C.Heightfield(matrix, { elementSize: cellX });
      primaryOffset = new C.Vec3(
        -((cols - 1) * cellX) * 0.5,
        0,
        ((rows - 1) * cellX) * 0.5,
      );
      const qHf = new C.Quaternion();
      qHf.setFromAxisAngle(new C.Vec3(1, 0, 0), -Math.PI / 2);
      primaryOrientation = qHf;
      volume = 1.0;
      break;
    }
  }

  const computedMass =
    config.type === "dynamic"
      ? config.mass !== undefined
        ? config.mass
        : Math.max(1e-4, volume * (config.density ?? 1000))
      : 0;

  const linDamp =
    config.type === "dynamic"
      ? (config.linearDamping ?? ctx.defaultLinearDamping)
      : 0;
  const angDamp =
    config.type === "dynamic"
      ? (config.angularDamping ?? ctx.defaultAngularDamping)
      : 0;

  const body = new C.Body({
    mass: computedMass,
    type: bodyType,
    material: mat,
    position: new C.Vec3(pos[0], pos[1], pos[2]),
    quaternion: new C.Quaternion(quat[0], quat[1], quat[2], quat[3]),
    linearDamping: linDamp,
    angularDamping: angDamp,
    allowSleep:
      config.type === "dynamic"
        ? (config.canSleep ?? ctx.defaultAllowSleeping)
        : false,
    collisionResponse: !config.isSensor,
    isTrigger: Boolean(config.isSensor),
  });

  if (primaryShape) {
    body.addShape(primaryShape, primaryOffset, primaryOrientation);
  }
  for (const extra of extraShapes) {
    body.addShape(extra.shape, extra.offset, extra.orientation);
  }

  if (config.linearVelocity) {
    body.velocity.set(
      config.linearVelocity[0],
      config.linearVelocity[1],
      config.linearVelocity[2],
    );
  }
  if (config.angularVelocity) {
    body.angularVelocity.set(
      config.angularVelocity[0],
      config.angularVelocity[1],
      config.angularVelocity[2],
    );
  }
  if (config.gravityScale !== undefined && config.gravityScale !== 1) {
    ctx.addDifferenceOnce(
      `Cannon-es Body has no per-body gravityScale; requested gravityScale=${config.gravityScale} uses world gravity.`,
    );
  }

  body.updateMassProperties();
  body.updateBoundingRadius();
  body.updateAABB();

  ctx.world.addBody(body);
  ctx.bodiesByStableId.set(config.id, body);
  ctx.stableIdByCannonId.set(body.id, config.id);
  ctx.geomMetaByStableId.set(config.id, {
    shape: config.shape,
    radius: config.radius,
    halfHeight: config.halfHeight,
    size: config.size,
  });
  if (config.type === "dynamic") {
    ctx.dynamicBodyIds.add(config.id);
  }
  return config.id;
}

export function removeCannonBody(ctx: CannonBodyContext, id: number): void {
  const body = ctx.bodiesByStableId.get(id);
  if (!body) return;
  ctx.world.removeBody(body);
  ctx.bodiesByStableId.delete(id);
  ctx.stableIdByCannonId.delete(body.id);
  ctx.geomMetaByStableId.delete(id);
  ctx.dynamicBodyIds.delete(id);
}
