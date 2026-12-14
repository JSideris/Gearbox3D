import type { Body } from "../../../typescript/src/Body.js";
import type { Fixture } from "../../../typescript/src/Fixture.js";
import { BODY_TYPES, SHAPES } from "../../../typescript/src/constants.js";
import type { World } from "../../../typescript/src/world.js";
import type { DragLineState } from "../runner/action-dispatcher.js";
import { resolveBodyByStableId } from "../runner/body-inspector.js";
import type { VisualHint } from "../scenarios/types.js";
import type { QueryVisuals, ViewportThreeModule } from "./types.js";
import type { ViewportStage } from "./viewport-stage.js";

interface InstancedBatch {
  mesh: any;
  bodyIds: number[];
  scales: Array<[number, number, number]>;
  hasSleepTintApplied: boolean;
}

interface ColorableMeshRef {
  mesh: any;
  baseMaterial: any;
  isSleepingMat: boolean;
}

interface IndividualEntry {
  mesh: any;
  bodyId: number;
  isDynamic: boolean;
  colorables: ColorableMeshRef[];
}

function normalizeQuat(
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

function quatFromZToNormal(
  nx: number,
  ny: number,
  nz: number,
): [number, number, number, number] {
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
  return normalizeQuat(-uy, ux, 0, 1 + uz);
}

/**
 * Incremental 3D convex hull triangulation (matching Gearbox3DDebugRenderer)
 * so indexless convex hulls render with accurate outward-facing polygonal faces.
 */
function buildConvexHullIndices(vertices: Float32Array): number[] {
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

const UNIT_BOX_EDGES = new Float32Array([
  -0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5,
  0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, -0.5,
  -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5,
  0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, -0.5,
  -0.5, -0.5, -0.5, -0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5,
  0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5,
]);

export class ViewportSceneVisuals {
  private readonly THREE: ViewportThreeModule;
  private readonly stage: ViewportStage;

  private instancedBatches: InstancedBatch[] = [];
  private individualEntries: IndividualEntry[] = [];
  private pickableObjects: any[] = [];

  private axisLines: any | null = null;
  private waterMesh: any | null = null;
  private jointLines: any | null = null;
  private selectionLines: any | null = null;
  private dragLines: any | null = null;
  private dragPositions = new Float32Array(6);
  private queryLines: any | null = null;

  // Preallocated hot-loop scratch objects (zero per-frame heap allocations)
  private readonly scratchPos: any;
  private readonly scratchQuat: any;
  private readonly scratchPrevQuat: any;
  private readonly scratchNextQuat: any;
  private readonly scratchScale: any;
  private readonly scratchMat: any;
  private readonly scratchColorAwake: any | null;
  private readonly scratchColorSleep: any | null;

  constructor(THREE: ViewportThreeModule, stage: ViewportStage) {
    this.THREE = THREE;
    this.stage = stage;

    this.scratchPos = new THREE.Vector3(0, 0, 0);
    this.scratchQuat = new THREE.Quaternion(0, 0, 0, 1);
    this.scratchPrevQuat = new THREE.Quaternion(0, 0, 0, 1);
    this.scratchNextQuat = new THREE.Quaternion(0, 0, 0, 1);
    this.scratchScale = new THREE.Vector3(1, 1, 1);
    this.scratchMat = new THREE.Matrix4();
    this.scratchColorAwake = THREE.Color ? new THREE.Color(0xffffff) : null;
    this.scratchColorSleep = THREE.Color ? new THREE.Color(0x889cb3) : null;
  }

  private getAttrCtor(): (new (array: ArrayLike<number>, itemSize: number) => any) | null {
    return (
      this.THREE.Float32BufferAttribute ?? this.THREE.BufferAttribute ?? null
    );
  }

  private buildBufferGeometry(
    positions: Float32Array,
    indices?: ArrayLike<number> | null,
  ): any | null {
    const T = this.THREE;
    const AttrCtor = this.getAttrCtor();
    if (!T.BufferGeometry || !AttrCtor) return null;
    const geom = this.stage.trackSceneGeometry(new T.BufferGeometry());
    geom.setAttribute("position", new AttrCtor(positions, 3));
    if (indices && indices.length > 0) {
      geom.setIndex(Array.from(indices));
    }
    geom.computeVertexNormals?.();
    return geom;
  }

  private createFixtureGeometryAndScale(
    world: World,
    f: Fixture,
  ): {
    geom: any;
    scale: [number, number, number];
    flatShading: boolean;
    doubleSide: boolean;
  } {
    const T = this.THREE;
    switch (f.shape) {
      case SHAPES.SPHERE: {
        const d = Math.max(0.05, f.radius * 2);
        return {
          geom: this.stage.sharedSphereGeometry,
          scale: [d, d, d],
          flatShading: false,
          doubleSide: false,
        };
      }
      case SHAPES.BOX:
        return {
          geom: this.stage.sharedCubeGeometry,
          scale: [f.hx * 2, f.hy * 2, f.hz * 2],
          flatShading: false,
          doubleSide: false,
        };
      case SHAPES.CYLINDER:
        return {
          geom: this.stage.trackSceneGeometry(
            new T.CylinderGeometry(f.radius, f.radius, f.halfHeight * 2, 24),
          ),
          scale: [1, 1, 1],
          flatShading: false,
          doubleSide: false,
        };
      case SHAPES.CAPSULE:
        return {
          geom: this.stage.trackSceneGeometry(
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
            const geom = this.buildBufferGeometry(desc.vertices, indices);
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
          geom: this.stage.sharedCubeGeometry,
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
          const geom = this.buildBufferGeometry(desc.vertices, desc.indices);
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
          geom: this.stage.sharedCubeGeometry,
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
          const geom = this.buildBufferGeometry(positions, indices);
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
          geom: this.stage.sharedCubeGeometry,
          scale: [1, 1, 1],
          flatShading: false,
          doubleSide: false,
        };
      }
      default:
        return {
          geom: this.stage.sharedCubeGeometry,
          scale: [0.5, 0.5, 0.5],
          flatShading: false,
          doubleSide: false,
        };
    }
  }

  build(world: World, hints: ReadonlyMap<number, VisualHint>): void {
    const T = this.THREE;
    const groups = new Map<
      string,
      {
        shape: "box" | "sphere";
        colorIndex: number;
        colorHex?: number;
        bodyIds: number[];
        scales: Array<[number, number, number]>;
      }
    >();

    const seenBodyIds = new Set<number>();

    for (const hint of hints.values()) {
      seenBodyIds.add(hint.bodyId);
      if (hint.hiddenInShowcase) continue;
      if (hint.shape === "plane") continue;

      const body = world.getBodyById(hint.bodyId);
      if (!body) continue;

      if (
        body.fixtures.length === 1 &&
        hint.instanceGroup &&
        T.InstancedMesh &&
        (hint.shape === "box" || hint.shape === "sphere")
      ) {
        let g = groups.get(hint.instanceGroup);
        if (!g) {
          g = {
            shape: hint.shape,
            colorIndex: hint.colorIndex ?? 0,
            colorHex: hint.colorHex,
            bodyIds: [],
            scales: [],
          };
          groups.set(hint.instanceGroup, g);
        }
        g.bodyIds.push(hint.bodyId);
        if (hint.shape === "box") {
          const s = hint.size ?? [1, 1, 1];
          g.scales.push([s[0], s[1], s[2]]);
        } else {
          const d = (hint.radius ?? 0.5) * 2;
          g.scales.push([d, d, d]);
        }
      } else {
        this.createBodyVisual(world, body, hint);
      }
    }

    // Fallback visuals for bodies without explicit visual hints
    world.iterateBodies((b) => {
      const id = b.id;
      if (id === undefined || seenBodyIds.has(id)) return;
      if (b.fixtures.length === 0) return;
      if (b.fixtures.length === 1 && b.fixtures[0].shape === SHAPES.PLANE) {
        return;
      }
      this.createBodyVisual(world, b, {
        bodyId: id,
        shape: b.fixtures.length > 1 ? "compound" : "box",
        colorIndex: id % 3,
      });
    });

    // Materialize InstancedMeshes for batched groups
    for (const g of groups.values()) {
      const geom =
        g.shape === "sphere"
          ? this.stage.sharedSphereGeometry
          : this.stage.sharedCubeGeometry;
      const mat = this.stage.resolveMaterial(g.colorHex, g.colorIndex);
      const mesh = new T.InstancedMesh!(geom, mat, g.bodyIds.length);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData = { instancedBodyIds: g.bodyIds };
      this.stage.litGroup.add(mesh);
      this.instancedBatches.push({
        mesh,
        bodyIds: g.bodyIds,
        scales: g.scales,
        hasSleepTintApplied: false,
      });
      this.pickableObjects.push(mesh);
    }
  }

  private createBodyVisual(world: World, body: Body, hint: VisualHint): void {
    const T = this.THREE;
    const isDynamic = body.type === BODY_TYPES.DYNAMIC_OBJECT;
    const isCompound = body.fixtures.length > 1 || hint.shape === "compound";

    if (isCompound && body.fixtures.length > 0) {
      const group = new T.Group();
      group.userData = { bodyId: hint.bodyId };
      const colorables: ColorableMeshRef[] = [];

      body.fixtures.forEach((f, idx) => {
        if (f.shape === SHAPES.PLANE) return;
        const { geom, scale, flatShading, doubleSide } =
          this.createFixtureGeometryAndScale(world, f);
        const childColorIdx = ((hint.colorIndex ?? 0) + idx) % 3;
        const mat = this.stage.resolveMaterial(
          idx === 0 ? hint.colorHex : undefined,
          childColorIdx,
          {
            flatShading,
            doubleSide,
            transparent: f.isSensor,
            opacity: f.isSensor ? 0.35 : 1.0,
            wireframe: f.isSensor,
          },
        );
        const child = new T.Mesh(geom, mat);
        child.scale?.set(scale[0], scale[1], scale[2]);
        child.position.set(f.localX, f.localY, f.localZ);
        const [lqx, lqy, lqz, lqw] = normalizeQuat(
          f.localQx,
          f.localQy,
          f.localQz,
          f.localQw,
        );
        child.quaternion.set(lqx, lqy, lqz, lqw);
        child.castShadow = !f.isSensor;
        child.receiveShadow = true;
        child.userData = { bodyId: hint.bodyId };
        group.add(child);
        this.pickableObjects.push(child);
        colorables.push({ mesh: child, baseMaterial: mat, isSleepingMat: false });
      });

      this.stage.litGroup.add(group);
      this.individualEntries.push({
        mesh: group,
        bodyId: hint.bodyId,
        isDynamic,
        colorables,
      });
      return;
    }

    // Single-fixture body
    const f0 = body.fixtures[0];
    let geom: any;
    let scale: [number, number, number] = [1, 1, 1];
    let flatShading = false;
    let doubleSide = false;

    if (
      f0 &&
      (f0.shape === SHAPES.CONVEX_HULL ||
        f0.shape === SHAPES.TRIANGLE_MESH ||
        f0.shape === SHAPES.HEIGHTFIELD ||
        hint.shape === "hull" ||
        hint.shape === "mesh" ||
        hint.shape === "heightfield")
    ) {
      const built = this.createFixtureGeometryAndScale(world, f0);
      geom = built.geom;
      scale = built.scale;
      flatShading = built.flatShading;
      doubleSide = built.doubleSide;
    } else if (f0 && hint.shape === "box" && !hint.size) {
      const built = this.createFixtureGeometryAndScale(world, f0);
      geom = built.geom;
      scale = built.scale;
    } else {
      switch (hint.shape) {
        case "sphere": {
          geom = this.stage.sharedSphereGeometry;
          const d = (hint.radius ?? f0?.radius ?? 0.5) * 2;
          scale = [d, d, d];
          break;
        }
        case "box":
          geom = this.stage.sharedCubeGeometry;
          scale = hint.size ?? [
            (f0?.hx ?? 0.5) * 2,
            (f0?.hy ?? 0.5) * 2,
            (f0?.hz ?? 0.5) * 2,
          ];
          break;
        case "cylinder":
          geom = this.stage.trackSceneGeometry(
            new T.CylinderGeometry(
              hint.radius ?? f0?.radius ?? 0.5,
              hint.radius ?? f0?.radius ?? 0.5,
              (hint.halfHeight ?? f0?.halfHeight ?? 0.5) * 2,
              24,
            ),
          );
          break;
        case "capsule": {
          const r = hint.radius ?? f0?.radius ?? 0.5;
          const hh = hint.halfHeight ?? f0?.halfHeight ?? 0.5;
          geom = this.stage.trackSceneGeometry(
            T.CapsuleGeometry
              ? new T.CapsuleGeometry(r, hh * 2, 8, 16)
              : new T.CylinderGeometry(r, r, (hh + r) * 2, 16),
          );
          break;
        }
        default:
          if (f0) {
            const built = this.createFixtureGeometryAndScale(world, f0);
            geom = built.geom;
            scale = built.scale;
            flatShading = built.flatShading;
            doubleSide = built.doubleSide;
          } else {
            geom = this.stage.sharedCubeGeometry;
            scale = hint.size ?? [1, 1, 1];
          }
          break;
      }
    }

    const isSensor = Boolean(f0?.isSensor);
    const mat = this.stage.resolveMaterial(hint.colorHex, hint.colorIndex ?? 0, {
      flatShading,
      doubleSide,
      transparent: isSensor,
      opacity: isSensor ? 0.35 : 1.0,
      wireframe: isSensor,
    });
    const mesh = new T.Mesh(geom, mat);
    mesh.scale?.set(scale[0], scale[1], scale[2]);
    mesh.castShadow = !isSensor && body.type !== BODY_TYPES.FIXED_OBJECT;
    mesh.receiveShadow = true;
    mesh.userData = { bodyId: hint.bodyId };
    this.stage.litGroup.add(mesh);
    this.individualEntries.push({
      mesh,
      bodyId: hint.bodyId,
      isDynamic,
      colorables: [{ mesh, baseMaterial: mat, isSleepingMat: false }],
    });
    this.pickableObjects.push(mesh);
  }

  /**
   * Synchronizes all lit meshes with the physics world using preallocated
   * scratch math objects (zero per-frame heap allocations).
   */
  syncLit(world: World, alpha: number, sleepTintEnabled = false): void {
    const t = Math.max(0, Math.min(1, alpha));
    const useInterp = t < 0.999;
    const sleepMat = this.stage.sleepingMaterial;

    for (let bi = 0; bi < this.instancedBatches.length; bi++) {
      const batch = this.instancedBatches[bi];
      let anyColorChange = false;
      for (let i = 0; i < batch.bodyIds.length; i++) {
        const b = world.getBodyById(batch.bodyIds[i]);
        if (!b) continue;
        if (useInterp) {
          this.scratchPos.set(
            b.prevX + (b.x - b.prevX) * t,
            b.prevY + (b.y - b.prevY) * t,
            b.prevZ + (b.z - b.prevZ) * t,
          );
          this.scratchPrevQuat.set(b.prevQx, b.prevQy, b.prevQz, b.prevQw);
          this.scratchNextQuat.set(b.qx, b.qy, b.qz, b.qw);
          if (this.scratchQuat.slerpQuaternions) {
            this.scratchQuat.slerpQuaternions(
              this.scratchPrevQuat,
              this.scratchNextQuat,
              t,
            );
          } else {
            this.scratchQuat.set(b.qx, b.qy, b.qz, b.qw);
          }
        } else {
          this.scratchPos.set(b.x, b.y, b.z);
          this.scratchQuat.set(b.qx, b.qy, b.qz, b.qw);
        }
        const s = batch.scales[i];
        this.scratchScale.set(s[0], s[1], s[2]);
        this.scratchMat.compose?.(
          this.scratchPos,
          this.scratchQuat,
          this.scratchScale,
        );
        batch.mesh.setMatrixAt(i, this.scratchMat);

        if (
          batch.mesh.setColorAt &&
          this.scratchColorAwake &&
          this.scratchColorSleep
        ) {
          if (sleepTintEnabled) {
            const tint =
              b.type === BODY_TYPES.DYNAMIC_OBJECT && b.isSleeping
                ? this.scratchColorSleep
                : this.scratchColorAwake;
            batch.mesh.setColorAt(i, tint);
            anyColorChange = true;
            batch.hasSleepTintApplied = true;
          } else if (batch.hasSleepTintApplied) {
            batch.mesh.setColorAt(i, this.scratchColorAwake);
            anyColorChange = true;
          }
        }
      }
      if (!sleepTintEnabled && batch.hasSleepTintApplied) {
        batch.hasSleepTintApplied = false;
      }
      if (batch.mesh.instanceMatrix) {
        batch.mesh.instanceMatrix.needsUpdate = true;
      }
      if (anyColorChange && batch.mesh.instanceColor) {
        batch.mesh.instanceColor.needsUpdate = true;
      }
      batch.mesh.computeBoundingSphere?.();
    }

    for (let ei = 0; ei < this.individualEntries.length; ei++) {
      const entry = this.individualEntries[ei];
      const b = world.getBodyById(entry.bodyId);
      if (!b) continue;
      if (useInterp) {
        entry.mesh.position.set(
          b.prevX + (b.x - b.prevX) * t,
          b.prevY + (b.y - b.prevY) * t,
          b.prevZ + (b.z - b.prevZ) * t,
        );
        this.scratchPrevQuat.set(b.prevQx, b.prevQy, b.prevQz, b.prevQw);
        this.scratchNextQuat.set(b.qx, b.qy, b.qz, b.qw);
        if (this.scratchQuat.slerpQuaternions) {
          this.scratchQuat.slerpQuaternions(
            this.scratchPrevQuat,
            this.scratchNextQuat,
            t,
          );
          entry.mesh.quaternion.set(
            this.scratchQuat.x,
            this.scratchQuat.y,
            this.scratchQuat.z,
            this.scratchQuat.w,
          );
        } else {
          entry.mesh.quaternion.set(b.qx, b.qy, b.qz, b.qw);
        }
      } else {
        entry.mesh.position.set(b.x, b.y, b.z);
        entry.mesh.quaternion.set(b.qx, b.qy, b.qz, b.qw);
      }

      if (entry.isDynamic && sleepMat) {
        const wantSleep = sleepTintEnabled && b.isSleeping;
        for (let ci = 0; ci < entry.colorables.length; ci++) {
          const ref = entry.colorables[ci];
          if (ref.isSleepingMat !== wantSleep) {
            ref.mesh.material = wantSleep ? sleepMat : ref.baseMaterial;
            ref.isSleepingMat = wantSleep;
          }
        }
      }
    }
  }

  syncBodyAxes(world: World, visible: boolean): void {
    if (!visible) {
      if (this.axisLines) this.axisLines.visible = false;
      return;
    }
    const T = this.THREE;
    const AttrCtor = this.getAttrCtor();
    if (!T.BufferGeometry || !AttrCtor || !T.LineSegments || !T.LineBasicMaterial) {
      return;
    }

    const bodyList: Array<{
      x: number;
      y: number;
      z: number;
      qx: number;
      qy: number;
      qz: number;
      qw: number;
    }> = [];
    world.iterateBodies((b) => {
      if (b.type === BODY_TYPES.FIXED_OBJECT) return;
      bodyList.push({
        x: b.x,
        y: b.y,
        z: b.z,
        qx: b.qx,
        qy: b.qy,
        qz: b.qz,
        qw: b.qw,
      });
    });

    const axisLen = 0.55;
    const positions = new Float32Array(bodyList.length * 18);
    for (let i = 0; i < bodyList.length; i++) {
      const b = bodyList[i];
      const base = i * 18;
      const { qx, qy, qz, qw } = b;
      const xx = qx * qx,
        yy = qy * qy,
        zz = qz * qz;
      const xy = qx * qy,
        xz = qx * qz,
        yz = qy * qz;
      const wx = qw * qx,
        wy = qw * qy,
        wz = qw * qz;

      const axX = (1 - 2 * (yy + zz)) * axisLen;
      const axY = 2 * (xy + wz) * axisLen;
      const axZ = 2 * (xz - wy) * axisLen;

      const ayX = 2 * (xy - wz) * axisLen;
      const ayY = (1 - 2 * (xx + zz)) * axisLen;
      const ayZ = 2 * (yz + wx) * axisLen;

      const azX = 2 * (xz + wy) * axisLen;
      const azY = 2 * (yz - wx) * axisLen;
      const azZ = (1 - 2 * (xx + yy)) * axisLen;

      positions[base + 0] = b.x;
      positions[base + 1] = b.y;
      positions[base + 2] = b.z;
      positions[base + 3] = b.x + axX;
      positions[base + 4] = b.y + axY;
      positions[base + 5] = b.z + axZ;

      positions[base + 6] = b.x;
      positions[base + 7] = b.y;
      positions[base + 8] = b.z;
      positions[base + 9] = b.x + ayX;
      positions[base + 10] = b.y + ayY;
      positions[base + 11] = b.z + ayZ;

      positions[base + 12] = b.x;
      positions[base + 13] = b.y;
      positions[base + 14] = b.z;
      positions[base + 15] = b.x + azX;
      positions[base + 16] = b.y + azY;
      positions[base + 17] = b.z + azZ;
    }

    if (!this.axisLines) {
      const geom = this.stage.trackSceneGeometry(new T.BufferGeometry());
      geom.setAttribute("position", new AttrCtor(positions, 3));
      const mat = this.stage.trackSceneMaterial(
        new T.LineBasicMaterial({ color: 0xff5416 }),
      );
      this.axisLines = new T.LineSegments(geom, mat);
      this.stage.overlayGroup.add(this.axisLines);
    } else {
      const attr = this.axisLines.geometry?.attributes?.position;
      if (attr && attr.array && attr.array.length === positions.length) {
        attr.array.set?.(positions);
        attr.needsUpdate = true;
      } else {
        this.axisLines.geometry.setAttribute(
          "position",
          new AttrCtor(positions, 3),
        );
      }
      this.axisLines.geometry.computeBoundingSphere?.();
    }
    this.axisLines.visible = true;
  }

  syncWater(world: World, visible: boolean): void {
    const water = visible ? world.waterPlane : null;
    if (!water) {
      if (this.waterMesh) this.waterMesh.visible = false;
      return;
    }
    if (!this.waterMesh) {
      const T = this.THREE;
      const geom = this.stage.trackSceneGeometry(new T.PlaneGeometry(60, 60));
      const matParams: Record<string, unknown> = {
        color: 0x0288d1,
        transparent: true,
        opacity: 0.3,
        roughness: 0.18,
        metalness: 0.08,
        depthWrite: false,
      };
      if (T.DoubleSide !== undefined) matParams.side = T.DoubleSide;
      const mat = this.stage.trackSceneMaterial(
        new T.MeshStandardMaterial(matParams),
      );
      this.waterMesh = new T.Mesh(geom, mat);
      this.waterMesh.name = "GearboxLitWaterPlane";
      this.stage.overlayGroup.add(this.waterMesh);
    }
    const n = water.normal ?? { x: 0, y: 1, z: 0 };
    const q = quatFromZToNormal(n.x, n.y, n.z);
    this.waterMesh.position.set(
      water.surfacePoint.x,
      water.surfacePoint.y,
      water.surfacePoint.z,
    );
    this.waterMesh.quaternion.set(q[0], q[1], q[2], q[3]);
    this.waterMesh.visible = true;
  }

  syncJoints(world: World, visible: boolean): void {
    const T = this.THREE;
    const AttrCtor = this.getAttrCtor();
    if (
      !visible ||
      !T.BufferGeometry ||
      !AttrCtor ||
      !T.LineSegments ||
      !T.LineBasicMaterial
    ) {
      if (this.jointLines) this.jointLines.visible = false;
      return;
    }

    const anchored: Array<{
      bodyA: Body;
      bodyB: Body;
      anchorA: { x: number; y: number; z: number };
      anchorB: { x: number; y: number; z: number };
    }> = [];
    for (const key of Object.keys(world.jointsByInternalId)) {
      const j = world.jointsByInternalId[Number(key)] as any;
      if (j && j.anchorA && j.anchorB && j.bodyA && j.bodyB) {
        anchored.push(j);
      }
    }

    if (anchored.length === 0) {
      if (this.jointLines) this.jointLines.visible = false;
      return;
    }

    const positions = new Float32Array(anchored.length * 6);
    for (let i = 0; i < anchored.length; i++) {
      const j = anchored[i];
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
      const geom = this.stage.trackSceneGeometry(new T.BufferGeometry());
      geom.setAttribute("position", new AttrCtor(positions, 3));
      const mat = this.stage.trackSceneMaterial(
        new T.LineBasicMaterial({ color: 0xf59e0b }),
      );
      this.jointLines = new T.LineSegments(geom, mat);
      this.stage.overlayGroup.add(this.jointLines);
    } else {
      const attr = this.jointLines.geometry?.attributes?.position;
      if (attr && attr.array && attr.array.length === positions.length) {
        attr.array.set?.(positions);
        attr.needsUpdate = true;
      } else {
        this.jointLines.geometry.setAttribute(
          "position",
          new AttrCtor(positions, 3),
        );
      }
      this.jointLines.geometry.computeBoundingSphere?.();
    }
    this.jointLines.visible = true;
  }

  syncSelectionHighlight(
    world: World,
    selectedBodyId: number | null,
    visible: boolean,
  ): void {
    if (!visible || selectedBodyId === null) {
      if (this.selectionLines) this.selectionLines.visible = false;
      return;
    }
    const body = resolveBodyByStableId(world, selectedBodyId);
    if (!body || body.fixtures.length === 0) {
      if (this.selectionLines) this.selectionLines.visible = false;
      return;
    }

    const T = this.THREE;
    const AttrCtor = this.getAttrCtor();
    if (!T.BufferGeometry || !AttrCtor || !T.LineSegments || !T.LineBasicMaterial) {
      return;
    }

    if (!this.selectionLines) {
      const geom = this.stage.trackSceneGeometry(new T.BufferGeometry());
      geom.setAttribute("position", new AttrCtor(UNIT_BOX_EDGES, 3));
      const mat = this.stage.trackSceneMaterial(
        new T.LineBasicMaterial({ color: 0xff5416 }),
      );
      this.selectionLines = new T.LineSegments(geom, mat);
      this.stage.overlayGroup.add(this.selectionLines);
    }

    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < body.fixtures.length; i++) {
      const aabb = body.fixtures[i].aabb;
      if (aabb.minX < minX) minX = aabb.minX;
      if (aabb.minY < minY) minY = aabb.minY;
      if (aabb.minZ < minZ) minZ = aabb.minZ;
      if (aabb.maxX > maxX) maxX = aabb.maxX;
      if (aabb.maxY > maxY) maxY = aabb.maxY;
      if (aabb.maxZ > maxZ) maxZ = aabb.maxZ;
    }
    if (!Number.isFinite(minX)) {
      this.selectionLines.visible = false;
      return;
    }
    const pad = 0.06;
    const sx = Math.max(0.15, Math.min(25, maxX - minX + pad));
    const sy = Math.max(0.15, Math.min(25, maxY - minY + pad));
    const sz = Math.max(0.15, Math.min(25, maxZ - minZ + pad));
    this.selectionLines.position.set(
      (minX + maxX) * 0.5,
      (minY + maxY) * 0.5,
      (minZ + maxZ) * 0.5,
    );
    this.selectionLines.scale.set(sx, sy, sz);
    this.selectionLines.visible = true;
  }

  syncDragLine(dragLine: DragLineState | null): void {
    if (!dragLine) {
      if (this.dragLines) this.dragLines.visible = false;
      return;
    }
    const T = this.THREE;
    const AttrCtor = this.getAttrCtor();
    if (!T.BufferGeometry || !AttrCtor || !T.LineSegments || !T.LineBasicMaterial) {
      return;
    }
    this.dragPositions[0] = dragLine.from[0];
    this.dragPositions[1] = dragLine.from[1];
    this.dragPositions[2] = dragLine.from[2];
    this.dragPositions[3] = dragLine.to[0];
    this.dragPositions[4] = dragLine.to[1];
    this.dragPositions[5] = dragLine.to[2];

    if (!this.dragLines) {
      const geom = this.stage.trackSceneGeometry(new T.BufferGeometry());
      geom.setAttribute("position", new AttrCtor(this.dragPositions, 3));
      const mat = this.stage.trackSceneMaterial(
        new T.LineBasicMaterial({ color: 0x10b981 }),
      );
      this.dragLines = new T.LineSegments(geom, mat);
      this.stage.overlayGroup.add(this.dragLines);
    } else {
      const attr = this.dragLines.geometry?.attributes?.position;
      if (attr?.array) {
        attr.array.set?.(this.dragPositions);
        attr.needsUpdate = true;
      }
      this.dragLines.geometry.computeBoundingSphere?.();
    }
    this.dragLines.visible = true;
  }

  syncQueryVisuals(visuals: QueryVisuals | null, visible: boolean): void {
    const T = this.THREE;
    const AttrCtor = this.getAttrCtor();
    if (
      !visible ||
      !visuals ||
      !T.BufferGeometry ||
      !AttrCtor ||
      !T.LineSegments ||
      !T.LineBasicMaterial
    ) {
      if (this.queryLines) this.queryLines.visible = false;
      return;
    }
    const segs = visuals.segments ?? [];
    const pts = visuals.points ?? [];
    if (segs.length === 0 && pts.length === 0) {
      if (this.queryLines) this.queryLines.visible = false;
      return;
    }

    const floats: number[] = [];
    for (const [a, b] of segs) {
      floats.push(a[0], a[1], a[2], b[0], b[1], b[2]);
    }
    const r = 0.16;
    for (const [x, y, z] of pts) {
      floats.push(x - r, y, z, x + r, y, z);
      floats.push(x, y - r, z, x, y + r, z);
      floats.push(x, y, z - r, x, y, z + r);
    }
    const positions = new Float32Array(floats);

    if (!this.queryLines) {
      const geom = this.stage.trackSceneGeometry(new T.BufferGeometry());
      geom.setAttribute("position", new AttrCtor(positions, 3));
      const mat = this.stage.trackSceneMaterial(
        new T.LineBasicMaterial({ color: 0x06b6d4 }),
      );
      this.queryLines = new T.LineSegments(geom, mat);
      this.stage.overlayGroup.add(this.queryLines);
    } else {
      this.queryLines.geometry.setAttribute(
        "position",
        new AttrCtor(positions, 3),
      );
      this.queryLines.geometry.computeBoundingSphere?.();
    }
    this.queryLines.visible = true;
  }

  getPickableObjects(): readonly any[] {
    return this.pickableObjects;
  }

  clear(): void {
    for (const batch of this.instancedBatches) {
      this.stage.litGroup.remove(batch.mesh);
      batch.mesh.dispose?.();
    }
    this.instancedBatches = [];

    for (const entry of this.individualEntries) {
      this.stage.litGroup.remove(entry.mesh);
    }
    this.individualEntries = [];
    this.pickableObjects = [];

    if (this.axisLines) {
      this.stage.overlayGroup.remove(this.axisLines);
      this.axisLines = null;
    }
    if (this.waterMesh) {
      this.stage.overlayGroup.remove(this.waterMesh);
      this.waterMesh = null;
    }
    if (this.jointLines) {
      this.stage.overlayGroup.remove(this.jointLines);
      this.jointLines = null;
    }
    if (this.selectionLines) {
      this.stage.overlayGroup.remove(this.selectionLines);
      this.selectionLines = null;
    }
    if (this.dragLines) {
      this.stage.overlayGroup.remove(this.dragLines);
      this.dragLines = null;
    }
    if (this.queryLines) {
      this.stage.overlayGroup.remove(this.queryLines);
      this.queryLines = null;
    }
  }
}
