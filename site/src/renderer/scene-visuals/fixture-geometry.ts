import type { Fixture } from "../../../../typescript/src/Fixture.js";
import { SHAPES } from "../../../../typescript/src/constants.js";
import type { World } from "../../../../typescript/src/world.js";
import type { ViewportThreeModule } from "../types.js";
import type { ViewportStage } from "../viewport-stage.js";

export interface FixtureGeometrySpec {
  geom: any;
  scale: [number, number, number];
  flatShading: boolean;
  doubleSide: boolean;
}

export function normalizeQuat(
  x: number,
  y: number,
  z: number,
  w: number,
): [number, number, number, number] {
  const len = Math.hypot(x, y, z, w);
  if (len < 1e-6) return [0, 0, 0, 1];
  const inv = 1 / len;
  return [x * inv, y * inv, z * inv, w * inv];
}

/**
 * Incremental 3D convex hull triangulation (matching Gearbox3DDebugRenderer)
 * so indexless convex hulls render with accurate outward-facing polygonal faces.
 */
export function buildConvexHullIndices(vertices: Float32Array): number[] {
  const n = Math.floor(vertices.length / 3);
  if (n < 3) return [];
  if (n === 3) return [0, 1, 2];

  const vx = (i: number) => vertices[i * 3];
  const vy = (i: number) => vertices[i * 3 + 1];
  const vz = (i: number) => vertices[i * 3 + 2];

  let i0 = 0;
  for (let i = 1; i < n; i++) {
    const x = vx(i);
    const y = vy(i);
    const z = vz(i);
    const bx = vx(i0);
    const by = vy(i0);
    const bz = vz(i0);
    if (x < bx || (x === bx && (y < by || (y === by && z < bz)))) {
      i0 = i;
    }
  }

  let i1 = i0;
  let maxDistSq = -1;
  for (let i = 0; i < n; i++) {
    if (i === i0) continue;
    const dx = vx(i) - vx(i0);
    const dy = vy(i) - vy(i0);
    const dz = vz(i) - vz(i0);
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > maxDistSq) {
      maxDistSq = d2;
      i1 = i;
    }
  }
  if (maxDistSq < 1e-10) return [];

  const e01x = vx(i1) - vx(i0);
  const e01y = vy(i1) - vy(i0);
  const e01z = vz(i1) - vz(i0);
  let i2 = i0;
  let maxAreaSq = -1;
  for (let i = 0; i < n; i++) {
    if (i === i0 || i === i1) continue;
    const px = vx(i) - vx(i0);
    const py = vy(i) - vy(i0);
    const pz = vz(i) - vz(i0);
    const cx = e01y * pz - e01z * py;
    const cy = e01z * px - e01x * pz;
    const cz = e01x * py - e01y * px;
    const a2 = cx * cx + cy * cy + cz * cz;
    if (a2 > maxAreaSq) {
      maxAreaSq = a2;
      i2 = i;
    }
  }
  if (maxAreaSq < 1e-10) return [];

  const e02x = vx(i2) - vx(i0);
  const e02y = vy(i2) - vy(i0);
  const e02z = vz(i2) - vz(i0);
  let bnx = e01y * e02z - e01z * e02y;
  let bny = e01z * e02x - e01x * e02z;
  let bnz = e01x * e02y - e01y * e02x;
  const bnLen = Math.hypot(bnx, bny, bnz) || 1;
  bnx /= bnLen;
  bny /= bnLen;
  bnz /= bnLen;

  let i3 = i0;
  let maxPlaneDist = -1;
  for (let i = 0; i < n; i++) {
    if (i === i0 || i === i1 || i === i2) continue;
    const d = Math.abs(
      (vx(i) - vx(i0)) * bnx + (vy(i) - vy(i0)) * bny + (vz(i) - vz(i0)) * bnz,
    );
    if (d > maxPlaneDist) {
      maxPlaneDist = d;
      i3 = i;
    }
  }

  if (maxPlaneDist < 1e-6) {
    const fan: number[] = [];
    for (let i = 1; i < n - 1; i++) fan.push(0, i, i + 1);
    return fan;
  }

  const intX = 0.25 * (vx(i0) + vx(i1) + vx(i2) + vx(i3));
  const intY = 0.25 * (vy(i0) + vy(i1) + vy(i2) + vy(i3));
  const intZ = 0.25 * (vz(i0) + vz(i1) + vz(i2) + vz(i3));

  interface HullFace {
    a: number;
    b: number;
    c: number;
    nx: number;
    ny: number;
    nz: number;
    offset: number;
  }

  const makeFace = (a: number, b: number, c: number): HullFace | null => {
    const ax = vx(a);
    const ay = vy(a);
    const az = vz(a);
    const e1x = vx(b) - ax;
    const e1y = vy(b) - ay;
    const e1z = vz(b) - az;
    const e2x = vx(c) - ax;
    const e2y = vy(c) - ay;
    const e2z = vz(c) - az;
    let fnx = e1y * e2z - e1z * e2y;
    let fny = e1z * e2x - e1x * e2z;
    let fnz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(fnx, fny, fnz);
    if (len < 1e-10) return null;
    fnx /= len;
    fny /= len;
    fnz /= len;
    if (fnx * (ax - intX) + fny * (ay - intY) + fnz * (az - intZ) < 0) {
      const tmp = b;
      b = c;
      c = tmp;
      fnx = -fnx;
      fny = -fny;
      fnz = -fnz;
    }
    return {
      a,
      b,
      c,
      nx: fnx,
      ny: fny,
      nz: fnz,
      offset: fnx * ax + fny * ay + fnz * az,
    };
  };

  let faces: HullFace[] = [];
  for (const [a, b, c] of [
    [i0, i1, i2],
    [i0, i1, i3],
    [i0, i2, i3],
    [i1, i2, i3],
  ] as Array<[number, number, number]>) {
    const f = makeFace(a, b, c);
    if (f) faces.push(f);
  }
  if (faces.length < 4) return [];

  let maxR2 = 0;
  for (let i = 0; i < n; i++) {
    const r2 = vx(i) * vx(i) + vy(i) * vy(i) + vz(i) * vz(i);
    if (r2 > maxR2) maxR2 = r2;
  }
  const scale = Math.max(1.0, Math.sqrt(maxR2));
  const eps = 1e-5 * scale;
  const visTol = 1e-6 * scale;
  const used = new Uint8Array(n);
  used[i0] = used[i1] = used[i2] = used[i3] = 1;

  for (let step = 0; step < n; step++) {
    let bestV = -1;
    let bestDist = eps;
    for (let vi = 0; vi < n; vi++) {
      if (used[vi]) continue;
      const px = vx(vi);
      const py = vy(vi);
      const pz = vz(vi);
      for (const f of faces) {
        const d = f.nx * px + f.ny * py + f.nz * pz - f.offset;
        if (d > bestDist) {
          bestDist = d;
          bestV = vi;
        }
      }
    }
    if (bestV < 0) break;
    used[bestV] = 1;

    const px = vx(bestV);
    const py = vy(bestV);
    const pz = vz(bestV);
    const horizon: Array<[number, number]> = [];
    const remaining: HullFace[] = [];

    const addEdge = (u: number, v: number) => {
      for (let i = 0; i < horizon.length; i++) {
        if (horizon[i][0] === v && horizon[i][1] === u) {
          horizon.splice(i, 1);
          return;
        }
      }
      horizon.push([u, v]);
    };

    for (const f of faces) {
      if (f.nx * px + f.ny * py + f.nz * pz - f.offset > visTol) {
        addEdge(f.a, f.b);
        addEdge(f.b, f.c);
        addEdge(f.c, f.a);
      } else {
        remaining.push(f);
      }
    }
    if (horizon.length === 0) continue;
    for (const [u, v] of horizon) {
      const nf = makeFace(u, v, bestV);
      if (nf) remaining.push(nf);
    }
    if (remaining.length > 0) faces = remaining;
  }

  const indices: number[] = [];
  for (const f of faces) indices.push(f.a, f.b, f.c);
  return indices;
}

function buildBufferGeometry(
  THREE: ViewportThreeModule,
  stage: ViewportStage,
  positions: Float32Array,
  indices?: ArrayLike<number> | null,
): any | null {
  const AttrCtor = THREE.Float32BufferAttribute ?? THREE.BufferAttribute ?? null;
  if (!THREE.BufferGeometry || !AttrCtor) return null;
  const geom = stage.trackSceneGeometry(new THREE.BufferGeometry());
  geom.setAttribute("position", new AttrCtor(positions, 3));
  if (indices && indices.length > 0) {
    geom.setIndex(Array.from(indices));
  }
  geom.computeVertexNormals?.();
  return geom;
}

export function createFixtureGeometryAndScale(
  THREE: ViewportThreeModule,
  stage: ViewportStage,
  world: World,
  f: Fixture,
): FixtureGeometrySpec {
  const T = THREE;
  switch (f.shape) {
    case SHAPES.SPHERE: {
      const d = Math.max(0.05, f.radius * 2);
      return {
        geom: stage.sharedSphereGeometry,
        scale: [d, d, d],
        flatShading: false,
        doubleSide: false,
      };
    }
    case SHAPES.BOX:
      return {
        geom: stage.sharedCubeGeometry,
        scale: [f.hx * 2, f.hy * 2, f.hz * 2],
        flatShading: false,
        doubleSide: false,
      };
    case SHAPES.CYLINDER:
      return {
        geom: stage.trackSceneGeometry(
          new T.CylinderGeometry(f.radius, f.radius, f.halfHeight * 2, 24),
        ),
        scale: [1, 1, 1],
        flatShading: false,
        doubleSide: false,
      };
    case SHAPES.CAPSULE:
      return {
        geom: stage.trackSceneGeometry(
          T.CapsuleGeometry
            ? new T.CapsuleGeometry(f.radius, f.halfHeight * 2, 8, 16)
            : new T.CylinderGeometry(
                f.radius,
                f.radius,
                (f.halfHeight + f.radius) * 2,
                16,
              ),
        ),
        scale: [1, 1, 1],
        flatShading: false,
        doubleSide: false,
      };
    case SHAPES.CONVEX_HULL: {
      const desc = world.getShapeDescriptor(f.shapeHandle);
      if (desc && desc.kind === "convexHull" && desc.vertices.length >= 9) {
        const indices =
          desc.indices && desc.indices.length >= 3
            ? desc.indices
            : buildConvexHullIndices(desc.vertices);
        if (indices.length >= 3) {
          const geom = buildBufferGeometry(THREE, stage, desc.vertices, indices);
          if (geom) {
            return {
              geom,
              scale: [1, 1, 1],
              flatShading: true,
              doubleSide: false,
            };
          }
        }
      }
      return {
        geom: stage.sharedCubeGeometry,
        scale: [0.8, 0.8, 0.8],
        flatShading: false,
        doubleSide: false,
      };
    }
    case SHAPES.TRIANGLE_MESH: {
      const desc = world.getShapeDescriptor(f.shapeHandle);
      if (
        desc &&
        desc.kind === "triangleMesh" &&
        desc.vertices.length >= 9 &&
        desc.indices.length >= 3
      ) {
        const geom = buildBufferGeometry(
          THREE,
          stage,
          desc.vertices,
          desc.indices,
        );
        if (geom) {
          return {
            geom,
            scale: [1, 1, 1],
            flatShading: true,
            doubleSide: true,
          };
        }
      }
      return {
        geom: stage.sharedCubeGeometry,
        scale: [1, 1, 1],
        flatShading: false,
        doubleSide: false,
      };
    }
    case SHAPES.HEIGHTFIELD: {
      const desc = world.getShapeDescriptor(f.shapeHandle);
      if (
        desc &&
        desc.kind === "heightfield" &&
        desc.rows >= 2 &&
        desc.cols >= 2 &&
        desc.heights.length >= desc.rows * desc.cols
      ) {
        const { rows, cols, cellSizeX, cellSizeZ, heights } = desc;
        const halfX = 0.5 * (cols - 1) * cellSizeX;
        const halfZ = 0.5 * (rows - 1) * cellSizeZ;
        const positions = new Float32Array(rows * cols * 3);
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const idx = r * cols + c;
            positions[idx * 3 + 0] = c * cellSizeX - halfX;
            positions[idx * 3 + 1] = heights[idx];
            positions[idx * 3 + 2] = r * cellSizeZ - halfZ;
          }
        }
        const indices: number[] = [];
        for (let r = 0; r < rows - 1; r++) {
          for (let c = 0; c < cols - 1; c++) {
            const i00 = r * cols + c;
            const i10 = r * cols + (c + 1);
            const i01 = (r + 1) * cols + c;
            const i11 = (r + 1) * cols + (c + 1);
            indices.push(i00, i01, i10, i10, i01, i11);
          }
        }
        const geom = buildBufferGeometry(THREE, stage, positions, indices);
        if (geom) {
          return {
            geom,
            scale: [1, 1, 1],
            flatShading: true,
            doubleSide: true,
          };
        }
      }
      return {
        geom: stage.sharedCubeGeometry,
        scale: [1, 1, 1],
        flatShading: false,
        doubleSide: false,
      };
    }
    default:
      return {
        geom: stage.sharedCubeGeometry,
        scale: [0.5, 0.5, 0.5],
        flatShading: false,
        doubleSide: false,
      };
  }
}
