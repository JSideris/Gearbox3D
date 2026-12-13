import {
  BODY_TYPES,
  HAS_PHYSICAL_COLLISION,
  IS_SLEEPING,
  SHAPES,
} from "./constants.js";
import type { World } from "./world.js";
import type { Body } from "./Body.js";
import type { Fixture } from "./Fixture.js";

/**
 * Minimal structural subset of Three.js (compatible with both WebGLRenderer and WebGPURenderer)
 * so Gearbox3D stays zero-dependency while providing first-class Three.js debug rendering.
 */
export interface ThreeLike {
  Group: new () => any;
  Mesh: new (geometry: any, material: any) => any;
  BoxGeometry: new (w: number, h: number, d: number) => any;
  SphereGeometry: new (r: number, wSegs?: number, hSegs?: number) => any;
  CylinderGeometry: new (
    rt: number,
    rb: number,
    h: number,
    segs?: number,
  ) => any;
  CapsuleGeometry?: new (
    r: number,
    len: number,
    capSegs?: number,
    radSegs?: number,
  ) => any;
  PlaneGeometry: new (w: number, h: number) => any;
  MeshStandardMaterial: new (params?: Record<string, unknown>) => any;
  BufferGeometry?: new () => any;
  Float32BufferAttribute?: new (
    array: ArrayLike<number>,
    itemSize: number,
  ) => any;
  BufferAttribute?: new (array: ArrayLike<number>, itemSize: number) => any;
  LineSegments?: new (geometry: any, material: any) => any;
  LineBasicMaterial?: new (params?: Record<string, unknown>) => any;
  DoubleSide?: any;
}

export interface DebugRendererOptions {
  wireframe?: boolean;
  showWater?: boolean;
  showJoints?: boolean;
  colors?: {
    dynamic?: number;
    sleeping?: number;
    fixed?: number;
    kinematic?: number;
    colliding?: number;
    sensor?: number;
    water?: number;
    joint?: number;
  };
}

interface BodyVisual {
  group: any;
  meshes: Map<Fixture, { mesh: any; material: any; isSensor: boolean }>;
}

type QuatTuple = [number, number, number, number];

function normalizeQuat(x: number, y: number, z: number, w: number): QuatTuple {
  const len = Math.hypot(x, y, z, w);
  if (len < 1e-6) return [0, 0, 0, 1];
  const inv = 1 / len;
  return [x * inv, y * inv, z * inv, w * inv];
}

function multiplyQuat(a: QuatTuple, b: QuatTuple): QuatTuple {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return normalizeQuat(
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  );
}

/**
 * Exact quaternion rotating Three.js PlaneGeometry's default +Z normal (0, 0, 1)
 * onto an arbitrary unit normal (nx, ny, nz).
 */
function quatFromZToNormal(nx: number, ny: number, nz: number): QuatTuple {
  const len = Math.hypot(nx, ny, nz);
  let ux = 0;
  let uy = 1;
  let uz = 0;
  if (len > 1e-6) {
    ux = nx / len;
    uy = ny / len;
    uz = nz / len;
  }
  if (uz > 0.999999) return [0, 0, 0, 1];
  if (uz < -0.999999) return [1, 0, 0, 0];
  // (0, 0, 1) x (ux, uy, uz) = (-uy, ux, 0)
  return normalizeQuat(-uy, ux, 0, 1 + uz);
}

/**
 * Exact shortest-path quaternion slerp from `a` to `b` at parameter `t` in [0, 1].
 */
function slerpQuat(
  ax: number,
  ay: number,
  az: number,
  aw: number,
  bx: number,
  by: number,
  bz: number,
  bw: number,
  t: number,
): QuatTuple {
  const lenA = Math.hypot(ax, ay, az, aw);
  const [nbx, nby, nbz, nbw] = normalizeQuat(bx, by, bz, bw);
  if (lenA < 1e-6) return [nbx, nby, nbz, nbw];
  const nax = ax / lenA;
  const nay = ay / lenA;
  const naz = az / lenA;
  const naw = aw / lenA;

  let tx = nbx;
  let ty = nby;
  let tz = nbz;
  let tw = nbw;
  let dot = nax * tx + nay * ty + naz * tz + naw * tw;
  if (dot < 0) {
    tx = -tx;
    ty = -ty;
    tz = -tz;
    tw = -tw;
    dot = -dot;
  }
  if (dot > 0.9995) {
    return normalizeQuat(
      nax + (tx - nax) * t,
      nay + (ty - nay) * t,
      naz + (tz - naz) * t,
      naw + (tw - naw) * t,
    );
  }
  const theta0 = Math.acos(Math.min(1, Math.max(-1, dot)));
  const sinTheta0 = Math.sin(theta0);
  const theta = theta0 * t;
  const s0 = Math.sin(theta0 - theta) / sinTheta0;
  const s1 = Math.sin(theta) / sinTheta0;
  return normalizeQuat(
    nax * s0 + tx * s1,
    nay * s0 + ty * s1,
    naz * s0 + tz * s1,
    naw * s0 + tw * s1,
  );
}

/**
 * Incremental 3D convex hull triangulation (mirrors C++ ConvexHullData::buildHullIfNeeded)
 * so indexless convex hulls render with accurate outward-facing polygonal faces.
 */
function buildConvexHullIndices(vertices: Float32Array): number[] {
  const n = Math.floor(vertices.length / 3);
  if (n < 3) return [];
  if (n === 3) return [0, 1, 2];

  const vx = (i: number) => vertices[i * 3];
  const vy = (i: number) => vertices[i * 3 + 1];
  const vz = (i: number) => vertices[i * 3 + 2];

  // 1. Extreme vertex i0 (min x, then y, then z)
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

  // 2. Farthest vertex i1 from i0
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

  // 3. Farthest vertex i2 from line (i0, i1)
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

  // 4. Farthest vertex i3 from plane (i0, i1, i2)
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

  // Fallback triangle fan if points are coplanar
  if (maxPlaneDist < 1e-6) {
    const fan: number[] = [];
    for (let i = 1; i < n - 1; i++) {
      fan.push(0, i, i + 1);
    }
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
  const initTris: [number, number, number][] = [
    [i0, i1, i2],
    [i0, i1, i3],
    [i0, i2, i3],
    [i1, i2, i3],
  ];
  for (const [a, b, c] of initTris) {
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
    const horizon: [number, number][] = [];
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
    if (remaining.length > 0) {
      faces = remaining;
    }
  }

  const indices: number[] = [];
  for (const f of faces) {
    indices.push(f.a, f.b, f.c);
  }
  return indices;
}

/**
 * Three.js / WebGPU debug renderer helper for Gearbox3D.
 * Reads zero-copy SoA transforms (with optional render interpolation) and syncs Three.js meshes.
 */
export class Gearbox3DDebugRenderer {
  private THREE: ThreeLike;
  private root: any;
  private scene: any;
  private world: World;
  private wireframe: boolean;
  private showWater: boolean;
  private showJoints: boolean;
  private colors: Required<NonNullable<DebugRendererOptions["colors"]>>;
  private visuals = new Map<Body, BodyVisual>();
  private waterMesh: any | null = null;
  private jointLines: any | null = null;

  constructor(
    THREE: ThreeLike,
    scene: any,
    world: World,
    options: DebugRendererOptions = {},
  ) {
    this.THREE = THREE;
    this.scene = scene;
    this.world = world;
    this.wireframe = options.wireframe ?? false;
    this.showWater = options.showWater ?? true;
    this.showJoints = options.showJoints ?? true;
    this.colors = {
      dynamic: options.colors?.dynamic ?? 0x4fc3f7,
      sleeping: options.colors?.sleeping ?? 0x78909c,
      fixed: options.colors?.fixed ?? 0x546e7a,
      kinematic: options.colors?.kinematic ?? 0xffb74d,
      colliding: options.colors?.colliding ?? 0xff7043,
      sensor: options.colors?.sensor ?? 0x81c784,
      water: options.colors?.water ?? 0x0288d1,
      joint: options.colors?.joint ?? 0xffd54f,
    };
    this.root = new THREE.Group();
    this.root.name = "Gearbox3DDebugRoot";
    this.scene.add(this.root);
  }

  private getAttributeCtor() {
    return (
      this.THREE.Float32BufferAttribute ?? this.THREE.BufferAttribute ?? null
    );
  }

  private buildBufferGeometry(
    positions: Float32Array,
    indices?: ArrayLike<number> | null,
  ): any | null {
    const T = this.THREE;
    const AttrCtor = this.getAttributeCtor();
    if (!T.BufferGeometry || !AttrCtor) return null;
    const geom = new T.BufferGeometry();
    geom.setAttribute("position", new AttrCtor(positions, 3));
    if (indices && indices.length > 0) {
      geom.setIndex(Array.from(indices));
    }
    geom.computeVertexNormals?.();
    return geom;
  }

  private createFixtureGeometry(fixture: Fixture): any {
    const T = this.THREE;
    switch (fixture.shape) {
      case SHAPES.POINT:
        return new T.SphereGeometry(0.08, 10, 8);
      case SHAPES.SPHERE:
        return new T.SphereGeometry(fixture.radius, 20, 14);
      case SHAPES.BOX:
        return new T.BoxGeometry(
          fixture.hx * 2,
          fixture.hy * 2,
          fixture.hz * 2,
        );
      case SHAPES.CYLINDER:
        return new T.CylinderGeometry(
          fixture.radius,
          fixture.radius,
          fixture.halfHeight * 2,
          20,
        );
      case SHAPES.CAPSULE:
        if (T.CapsuleGeometry) {
          return new T.CapsuleGeometry(
            fixture.radius,
            fixture.halfHeight * 2,
            8,
            16,
          );
        }
        return new T.CylinderGeometry(
          fixture.radius,
          fixture.radius,
          (fixture.halfHeight + fixture.radius) * 2,
          16,
        );
      case SHAPES.PLANE:
        return new T.PlaneGeometry(40, 40);
      case SHAPES.TRIANGLE_MESH: {
        const desc = this.world.getShapeDescriptor(fixture.shapeHandle);
        if (
          desc &&
          desc.kind === "triangleMesh" &&
          desc.vertices.length >= 9 &&
          desc.indices.length >= 3
        ) {
          const geom = this.buildBufferGeometry(desc.vertices, desc.indices);
          if (geom) return geom;
        }
        return new T.BoxGeometry(0.5, 0.5, 0.5);
      }
      case SHAPES.HEIGHTFIELD: {
        const desc = this.world.getShapeDescriptor(fixture.shapeHandle);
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
          const geom = this.buildBufferGeometry(positions, indices);
          if (geom) return geom;
        }
        return new T.BoxGeometry(0.5, 0.5, 0.5);
      }
      case SHAPES.CONVEX_HULL: {
        const desc = this.world.getShapeDescriptor(fixture.shapeHandle);
        if (desc && desc.kind === "convexHull" && desc.vertices.length >= 9) {
          const indices =
            desc.indices && desc.indices.length >= 3
              ? desc.indices
              : buildConvexHullIndices(desc.vertices);
          if (indices.length >= 3) {
            const geom = this.buildBufferGeometry(desc.vertices, indices);
            if (geom) return geom;
          }
        }
        return new T.BoxGeometry(0.5, 0.5, 0.5);
      }
      default:
        return new T.BoxGeometry(0.5, 0.5, 0.5);
    }
  }

  private pickColor(body: Body, isSensor: boolean): number {
    if (isSensor) return this.colors.sensor;
    if (body.type === BODY_TYPES.FIXED_OBJECT) return this.colors.fixed;
    if (body.type === BODY_TYPES.KINEMATIC_OBJECT) return this.colors.kinematic;
    if ((body.flags & IS_SLEEPING) !== 0) return this.colors.sleeping;
    if ((body.flags & HAS_PHYSICAL_COLLISION) !== 0)
      return this.colors.colliding;
    return this.colors.dynamic;
  }

  private ensureBodyVisual(body: Body): BodyVisual {
    let vis = this.visuals.get(body);
    if (!vis) {
      const group = new this.THREE.Group();
      this.root.add(group);
      vis = { group, meshes: new Map() };
      this.visuals.set(body, vis);
    }

    const liveFixtures = new Set<Fixture>();
    for (const fixture of body.fixtures) {
      liveFixtures.add(fixture);
      if (vis.meshes.has(fixture)) continue;
      const geom = this.createFixtureGeometry(fixture);
      const isFacetedMesh =
        fixture.shape === SHAPES.TRIANGLE_MESH ||
        fixture.shape === SHAPES.HEIGHTFIELD ||
        fixture.shape === SHAPES.CONVEX_HULL;
      const matParams: Record<string, unknown> = {
        color: this.pickColor(body, fixture.isSensor),
        wireframe: this.wireframe || fixture.isSensor,
        transparent: fixture.isSensor,
        opacity: fixture.isSensor ? 0.35 : 1.0,
        roughness: 0.55,
        metalness: 0.1,
      };
      if (isFacetedMesh) {
        matParams.flatShading = true;
      }
      if (
        this.THREE.DoubleSide !== undefined &&
        (fixture.shape === SHAPES.PLANE ||
          fixture.shape === SHAPES.TRIANGLE_MESH ||
          fixture.shape === SHAPES.HEIGHTFIELD)
      ) {
        matParams.side = this.THREE.DoubleSide;
      }
      const mat = new this.THREE.MeshStandardMaterial(matParams);
      const mesh = new this.THREE.Mesh(geom, mat);
      const localQ = normalizeQuat(
        fixture.localQx,
        fixture.localQy,
        fixture.localQz,
        fixture.localQw,
      );
      if (fixture.shape === SHAPES.PLANE) {
        const planeQ = quatFromZToNormal(fixture.nx, fixture.ny, fixture.nz);
        const finalQ = multiplyQuat(localQ, planeQ);
        mesh.quaternion.set(finalQ[0], finalQ[1], finalQ[2], finalQ[3]);
      } else {
        mesh.quaternion.set(localQ[0], localQ[1], localQ[2], localQ[3]);
      }
      mesh.position.set(fixture.localX, fixture.localY, fixture.localZ);
      vis.group.add(mesh);
      vis.meshes.set(fixture, {
        mesh,
        material: mat,
        isSensor: fixture.isSensor,
      });
    }

    // Remove visuals for any fixtures detached from this body
    for (const [fixture, entry] of vis.meshes.entries()) {
      if (!liveFixtures.has(fixture)) {
        vis.group.remove(entry.mesh);
        entry.mesh.geometry?.dispose?.();
        entry.material?.dispose?.();
        vis.meshes.delete(fixture);
      }
    }
    return vis;
  }

  private syncWaterOverlay(): void {
    const water = this.showWater ? this.world.waterPlane : null;
    if (!water) {
      if (this.waterMesh) {
        this.root.remove(this.waterMesh);
        this.waterMesh.geometry?.dispose?.();
        this.waterMesh.material?.dispose?.();
        this.waterMesh = null;
      }
      return;
    }
    if (!this.waterMesh) {
      const T = this.THREE;
      const geom = new T.PlaneGeometry(60, 60);
      const matParams: Record<string, unknown> = {
        color: this.colors.water,
        transparent: true,
        opacity: 0.35,
        roughness: 0.2,
        metalness: 0.1,
        depthWrite: false,
      };
      if (T.DoubleSide !== undefined) {
        matParams.side = T.DoubleSide;
      }
      const mat = new T.MeshStandardMaterial(matParams);
      this.waterMesh = new T.Mesh(geom, mat);
      this.waterMesh.name = "Gearbox3DWaterPlane";
      this.root.add(this.waterMesh);
    }
    const n = water.normal ?? { x: 0, y: 1, z: 0 };
    const q = quatFromZToNormal(n.x, n.y, n.z);
    this.waterMesh.position.set(
      water.surfacePoint.x,
      water.surfacePoint.y,
      water.surfacePoint.z,
    );
    this.waterMesh.quaternion.set(q[0], q[1], q[2], q[3]);
  }

  private syncJointOverlay(): void {
    const T = this.THREE;
    const AttrCtor = this.getAttributeCtor();
    if (
      !this.showJoints ||
      !T.BufferGeometry ||
      !AttrCtor ||
      !T.LineSegments ||
      !T.LineBasicMaterial
    ) {
      if (this.jointLines) {
        this.root.remove(this.jointLines);
        this.jointLines.geometry?.dispose?.();
        this.jointLines.material?.dispose?.();
        this.jointLines = null;
      }
      return;
    }

    const anchoredJoints: Array<{
      bodyA: Body;
      bodyB: Body;
      anchorA: { x: number; y: number; z: number };
      anchorB: { x: number; y: number; z: number };
    }> = [];
    for (const key of Object.keys(this.world.jointsByInternalId)) {
      const joint = this.world.jointsByInternalId[Number(key)] as any;
      if (
        joint &&
        joint.anchorA &&
        joint.anchorB &&
        joint.bodyA &&
        joint.bodyB
      ) {
        anchoredJoints.push(joint);
      }
    }

    if (anchoredJoints.length === 0) {
      if (this.jointLines) {
        this.root.remove(this.jointLines);
        this.jointLines.geometry?.dispose?.();
        this.jointLines.material?.dispose?.();
        this.jointLines = null;
      }
      return;
    }

    const neededLen = anchoredJoints.length * 6;
    const positions = new Float32Array(neededLen);
    for (let i = 0; i < anchoredJoints.length; i++) {
      const j = anchoredJoints[i];
      const wa = j.bodyA.localToWorld(j.anchorA);
      const wb = j.bodyB.localToWorld(j.anchorB);
      const base = i * 6;
      positions[base + 0] = wa.x;
      positions[base + 1] = wa.y;
      positions[base + 2] = wa.z;
      positions[base + 3] = wb.x;
      positions[base + 4] = wb.y;
      positions[base + 5] = wb.z;
    }

    if (!this.jointLines) {
      const geom = new T.BufferGeometry();
      geom.setAttribute("position", new AttrCtor(positions, 3));
      const mat = new T.LineBasicMaterial({ color: this.colors.joint });
      this.jointLines = new T.LineSegments(geom, mat);
      this.jointLines.name = "Gearbox3DJointLines";
      this.root.add(this.jointLines);
    } else {
      const attr = this.jointLines.geometry?.attributes?.position;
      if (attr && attr.array && attr.array.length === neededLen) {
        attr.array.set(positions);
        attr.needsUpdate = true;
      } else {
        this.jointLines.geometry.setAttribute(
          "position",
          new AttrCtor(positions, 3),
        );
      }
      this.jointLines.geometry.computeBoundingSphere?.();
    }
  }

  /**
   * Synchronizes all Three.js meshes with the current Gearbox3D SoA heap.
   * Pass `alpha` in [0, 1] for smooth fixed-timestep render interpolation.
   */
  sync(alpha = 1.0): void {
    const liveBodies = new Set<Body>();
    for (const key of Object.keys(this.world.bodiesByInternalId)) {
      const body = this.world.bodiesByInternalId[Number(key)];
      if (!body) continue;
      liveBodies.add(body);
      const vis = this.ensureBodyVisual(body);

      if (alpha >= 0.999) {
        vis.group.position.set(body.x, body.y, body.z);
        vis.group.quaternion.set(body.qx, body.qy, body.qz, body.qw);
      } else {
        const t = Math.max(0, Math.min(1, alpha));
        const px = body.prevX + (body.x - body.prevX) * t;
        const py = body.prevY + (body.y - body.prevY) * t;
        const pz = body.prevZ + (body.z - body.prevZ) * t;
        const q = slerpQuat(
          body.prevQx,
          body.prevQy,
          body.prevQz,
          body.prevQw,
          body.qx,
          body.qy,
          body.qz,
          body.qw,
          t,
        );
        vis.group.position.set(px, py, pz);
        vis.group.quaternion.set(q[0], q[1], q[2], q[3]);
      }

      for (const entry of vis.meshes.values()) {
        const targetColor = this.pickColor(body, entry.isSensor);
        if (entry.material.color?.setHex) {
          entry.material.color.setHex(targetColor);
        }
      }
    }

    // Remove visuals for destroyed or cleared bodies
    for (const [body, vis] of this.visuals.entries()) {
      if (!liveBodies.has(body)) {
        this.root.remove(vis.group);
        for (const entry of vis.meshes.values()) {
          entry.mesh.geometry?.dispose?.();
          entry.material?.dispose?.();
        }
        this.visuals.delete(body);
      }
    }

    this.syncWaterOverlay();
    this.syncJointOverlay();
  }

  clear(): void {
    for (const vis of this.visuals.values()) {
      this.root.remove(vis.group);
      for (const entry of vis.meshes.values()) {
        entry.mesh.geometry?.dispose?.();
        entry.material?.dispose?.();
      }
    }
    this.visuals.clear();
    if (this.waterMesh) {
      this.root.remove(this.waterMesh);
      this.waterMesh.geometry?.dispose?.();
      this.waterMesh.material?.dispose?.();
      this.waterMesh = null;
    }
    if (this.jointLines) {
      this.root.remove(this.jointLines);
      this.jointLines.geometry?.dispose?.();
      this.jointLines.material?.dispose?.();
      this.jointLines = null;
    }
  }

  dispose(): void {
    this.clear();
    this.scene.remove(this.root);
  }
}
