import * as C from "../src/constants";
import { World } from "../src/world";
import { Gearbox3DDebugRenderer, type ThreeLike } from "../src/DebugRenderer";
import type { CppWorld } from "../src/wasm-types";

function rotateVecByQuat(
  q: { x: number; y: number; z: number; w: number },
  v: { x: number; y: number; z: number },
) {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
}

class MockVec3 {
  x = 0;
  y = 0;
  z = 0;
  set(x: number, y: number, z: number) {
    this.x = x;
    this.y = y;
    this.z = z;
  }
}

class MockQuat {
  x = 0;
  y = 0;
  z = 0;
  w = 1;
  set(x: number, y: number, z: number, w: number) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.w = w;
  }
}

class MockObject3D {
  name = "";
  children: any[] = [];
  position = new MockVec3();
  rotation = new MockVec3();
  quaternion = new MockQuat();
  add(child: any) {
    this.children.push(child);
  }
  remove(child: any) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) this.children.splice(idx, 1);
  }
}

class MockBufferAttribute {
  array: Float32Array;
  itemSize: number;
  needsUpdate = false;
  constructor(array: ArrayLike<number>, itemSize: number) {
    this.array =
      array instanceof Float32Array ? array : new Float32Array(array);
    this.itemSize = itemSize;
  }
}

class MockBufferGeometry {
  type = "BufferGeometry";
  attributes: Record<string, MockBufferAttribute> = {};
  index: number[] | null = null;
  computeVertexNormals = jest.fn();
  computeBoundingSphere = jest.fn();
  dispose = jest.fn();
  setAttribute(name: string, attr: MockBufferAttribute) {
    this.attributes[name] = attr;
  }
  setIndex(idx: number[]) {
    this.index = idx;
  }
}

function createMockThree(
  options: { includeBufferGeometry?: boolean; includeLines?: boolean } = {},
) {
  const includeBufferGeometry = options.includeBufferGeometry ?? true;
  const includeLines = options.includeLines ?? true;

  class MockGroup extends MockObject3D {
    type = "Group";
  }
  class MockMesh extends MockObject3D {
    type = "Mesh";
    geometry: any;
    material: any;
    constructor(geometry: any, material: any) {
      super();
      this.geometry = geometry;
      this.material = material;
    }
  }
  class MockBoxGeometry {
    type = "BoxGeometry";
    dispose = jest.fn();
    constructor(
      public w: number,
      public h: number,
      public d: number,
    ) {}
  }
  class MockSphereGeometry {
    type = "SphereGeometry";
    dispose = jest.fn();
    constructor(
      public r: number,
      public wSegs?: number,
      public hSegs?: number,
    ) {}
  }
  class MockCylinderGeometry {
    type = "CylinderGeometry";
    dispose = jest.fn();
    constructor(
      public rt: number,
      public rb: number,
      public h: number,
      public segs?: number,
    ) {}
  }
  class MockCapsuleGeometry {
    type = "CapsuleGeometry";
    dispose = jest.fn();
    constructor(
      public r: number,
      public len: number,
      public capSegs?: number,
      public radSegs?: number,
    ) {}
  }
  class MockPlaneGeometry {
    type = "PlaneGeometry";
    dispose = jest.fn();
    constructor(
      public w: number,
      public h: number,
    ) {}
  }
  class MockMeshStandardMaterial {
    type = "MeshStandardMaterial";
    params: Record<string, unknown>;
    color: { hex: number; setHex: (h: number) => void };
    dispose = jest.fn();
    constructor(params: Record<string, unknown> = {}) {
      this.params = params;
      const selfColor = {
        hex: (params.color as number) ?? 0xffffff,
        setHex(h: number) {
          selfColor.hex = h;
        },
      };
      this.color = selfColor;
    }
  }
  class MockLineSegments extends MockObject3D {
    type = "LineSegments";
    geometry: any;
    material: any;
    constructor(geometry: any, material: any) {
      super();
      this.geometry = geometry;
      this.material = material;
    }
  }
  class MockLineBasicMaterial {
    type = "LineBasicMaterial";
    params: Record<string, unknown>;
    dispose = jest.fn();
    constructor(params: Record<string, unknown> = {}) {
      this.params = params;
    }
  }

  const THREE: ThreeLike = {
    Group: MockGroup,
    Mesh: MockMesh,
    BoxGeometry: MockBoxGeometry,
    SphereGeometry: MockSphereGeometry,
    CylinderGeometry: MockCylinderGeometry,
    CapsuleGeometry: MockCapsuleGeometry,
    PlaneGeometry: MockPlaneGeometry,
    MeshStandardMaterial: MockMeshStandardMaterial,
    DoubleSide: 2,
  };

  if (includeBufferGeometry) {
    THREE.BufferGeometry = MockBufferGeometry;
    THREE.Float32BufferAttribute = MockBufferAttribute;
  }
  if (includeLines) {
    THREE.LineSegments = MockLineSegments;
    THREE.LineBasicMaterial = MockLineBasicMaterial;
  }

  const scene = new MockGroup();
  return { THREE, scene };
}

function createMockWorld() {
  const bodyFloats = new Float32Array(C.MAX_BODIES * C.BODY_SIZE_F);
  const bodyInts = new Int32Array(C.MAX_BODIES * C.BODY_SIZE_I);
  const fixtureFloats = new Float32Array(C.MAX_FIXTURES * C.FIXTURE_SIZE_F);
  const fixtureInts = new Int32Array(C.MAX_FIXTURES * C.FIXTURE_SIZE_I);

  let bodyCount = 0;
  let fixtureCount = 0;
  let nextShapeHandle = 0;
  let failNextShape = false;

  const setBodyF = (idx: number, offset: number, v: number) => {
    bodyFloats[offset * C.MAX_BODIES + idx] = v;
  };
  const setBodyI = (idx: number, offset: number, v: number) => {
    bodyInts[offset * C.MAX_BODIES + idx] = v;
  };
  const setFixF = (idx: number, offset: number, v: number) => {
    fixtureFloats[offset * C.MAX_FIXTURES + idx] = v;
  };
  const setFixI = (idx: number, offset: number, v: number) => {
    fixtureInts[offset * C.MAX_FIXTURES + idx] = v;
  };

  const bodyIdxById = new Map<number, number>();

  const cppWorld: Partial<CppWorld> = {
    getLiveBodyFloatData: () => bodyFloats,
    getLiveBodyIntData: () => bodyInts,
    getLiveFixtureFloatData: () => fixtureFloats,
    getLiveFixtureIntData: () => fixtureInts,
    getEventData: () => new Float32Array(0),
    getEventCount: () => 0,
    getBodyCount: () => bodyCount,
    getFixtureCount: () => fixtureCount,
    createBody(internalId: number, opts: any = {}) {
      const idx = bodyCount++;
      bodyIdxById.set(internalId, idx);
      setBodyI(idx, C.BODY_ID_OFFSET, internalId);
      setBodyI(
        idx,
        C.BODY_TYPE_OFFSET,
        opts.type ?? C.BODY_TYPES.DYNAMIC_OBJECT,
      );
      setBodyI(idx, C.BODY_FLAGS_OFFSET, 0);
      setBodyF(idx, C.BODY_X_OFFSET, opts.x ?? 0);
      setBodyF(idx, C.BODY_Y_OFFSET, opts.y ?? 0);
      setBodyF(idx, C.BODY_Z_OFFSET, opts.z ?? 0);
      setBodyF(idx, C.BODY_QX_OFFSET, opts.qx ?? 0);
      setBodyF(idx, C.BODY_QY_OFFSET, opts.qy ?? 0);
      setBodyF(idx, C.BODY_QZ_OFFSET, opts.qz ?? 0);
      setBodyF(idx, C.BODY_QW_OFFSET, opts.qw ?? 1);
      setBodyF(idx, C.BODY_PREV_X_OFFSET, opts.x ?? 0);
      setBodyF(idx, C.BODY_PREV_Y_OFFSET, opts.y ?? 0);
      setBodyF(idx, C.BODY_PREV_Z_OFFSET, opts.z ?? 0);
      setBodyF(idx, C.BODY_PREV_QX_OFFSET, opts.qx ?? 0);
      setBodyF(idx, C.BODY_PREV_QY_OFFSET, opts.qy ?? 0);
      setBodyF(idx, C.BODY_PREV_QZ_OFFSET, opts.qz ?? 0);
      setBodyF(idx, C.BODY_PREV_QW_OFFSET, opts.qw ?? 1);
      return idx;
    },
    createFixture(bodyInternalId: number, fixtureId: number, opts: any = {}) {
      const idx = fixtureCount++;
      const bIdx = bodyIdxById.get(bodyInternalId) ?? 0;
      setFixI(idx, C.FIXTURE_ID_OFFSET, fixtureId);
      setFixI(idx, C.FIXTURE_BODY_INDEX_OFFSET, bIdx);
      setFixI(idx, C.FIXTURE_SHAPE_OFFSET, opts.shape ?? C.SHAPES.SPHERE);
      setFixI(
        idx,
        C.FIXTURE_FLAGS_OFFSET,
        opts.isSensor ? C.FIXTURE_FLAGS.IS_SENSOR : 0,
      );
      setFixI(idx, C.FIXTURE_SHAPE_HANDLE_OFFSET, opts.shapeHandle ?? -1);

      setFixF(idx, C.FIXTURE_LOCAL_X_OFFSET, opts.localX ?? 0);
      setFixF(idx, C.FIXTURE_LOCAL_Y_OFFSET, opts.localY ?? 0);
      setFixF(idx, C.FIXTURE_LOCAL_Z_OFFSET, opts.localZ ?? 0);
      setFixF(idx, C.FIXTURE_LOCAL_QX_OFFSET, opts.localQx ?? 0);
      setFixF(idx, C.FIXTURE_LOCAL_QY_OFFSET, opts.localQy ?? 0);
      setFixF(idx, C.FIXTURE_LOCAL_QZ_OFFSET, opts.localQz ?? 0);
      setFixF(idx, C.FIXTURE_LOCAL_QW_OFFSET, opts.localQw ?? 1);

      setFixF(
        idx,
        C.FIXTURE_HX_OFFSET,
        opts.hx ?? (opts.width ? opts.width * 0.5 : (opts.radius ?? 0.5)),
      );
      setFixF(
        idx,
        C.FIXTURE_HY_OFFSET,
        opts.hy ?? (opts.height ? opts.height * 0.5 : (opts.halfHeight ?? 0.5)),
      );
      setFixF(
        idx,
        C.FIXTURE_HZ_OFFSET,
        opts.hz ?? (opts.depth ? opts.depth * 0.5 : 0.5),
      );
      setFixF(idx, C.FIXTURE_EXTRA_0_OFFSET, opts.nx ?? 0);
      setFixF(idx, C.FIXTURE_EXTRA_1_OFFSET, opts.ny ?? 1);
      setFixF(idx, C.FIXTURE_EXTRA_2_OFFSET, opts.nz ?? 0);
      return idx;
    },
    getBody(id: number) {
      const idx = bodyIdxById.get(id);
      if (idx === undefined) return null;
      return {
        sleep: () => {},
        wakeUp: () => {},
        forceWakeUp: () => {},
        setEnabled: () => {},
        getCCDEnabled: () => false,
        setCCDEnabled: () => {},
        canSleep: true,
        sleepTimeRequired: 1,
        getX: () => bodyFloats[C.BODY_X_OFFSET * C.MAX_BODIES + idx],
        setX: (v: number) => setBodyF(idx, C.BODY_X_OFFSET, v),
        getY: () => bodyFloats[C.BODY_Y_OFFSET * C.MAX_BODIES + idx],
        setY: (v: number) => setBodyF(idx, C.BODY_Y_OFFSET, v),
        getZ: () => bodyFloats[C.BODY_Z_OFFSET * C.MAX_BODIES + idx],
        setZ: (v: number) => setBodyF(idx, C.BODY_Z_OFFSET, v),
        setOrientation: (qx: number, qy: number, qz: number, qw: number) => {
          setBodyF(idx, C.BODY_QX_OFFSET, qx);
          setBodyF(idx, C.BODY_QY_OFFSET, qy);
          setBodyF(idx, C.BODY_QZ_OFFSET, qz);
          setBodyF(idx, C.BODY_QW_OFFSET, qw);
        },
        setMass: () => {},
        setMassProperties: () => true,
        recomputeMassProperties: () => {},
      };
    },
    getFixture: () => null,
    getJoint: () => null,
    createConvexHullShape: () =>
      failNextShape ? ((failNextShape = false), -1) : nextShapeHandle++,
    createTriangleMeshShape: () =>
      failNextShape ? ((failNextShape = false), -1) : nextShapeHandle++,
    createHeightfieldShape: () =>
      failNextShape ? ((failNextShape = false), -1) : nextShapeHandle++,
    releaseShape: jest.fn(),
    setWater: jest.fn(() => true),
    clearWater: jest.fn(),
    createHingeJoint: jest.fn(),
    createBallSocketJoint: jest.fn(),
    createDistanceJoint: jest.fn(),
    createSpringJoint: jest.fn(),
    createSliderJoint: jest.fn(),
    createGearJoint: jest.fn(),
    removeJoint: jest.fn(),
    removeObject: jest.fn(() => 0),
    clear: jest.fn(() => {
      bodyCount = 0;
      fixtureCount = 0;
      bodyIdxById.clear();
    }),
    delete: jest.fn(),
  };

  const world = new World(cppWorld as CppWorld);
  return {
    world,
    cppWorld,
    setBodyF,
    setFailNextShape: () => {
      failNextShape = true;
    },
  };
}

describe("Phase E — World Pooled Shape Descriptors, Water Plane & Fixture Getters", () => {
  test("World tracks shape descriptors on create, releaseShape, clear, and destroy", () => {
    const { world, setFailNextShape } = createMockWorld();

    const hullH = world.createConvexHullShape([
      0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1,
    ]);
    const meshH = world.createTriangleMeshShape(
      [0, 0, 0, 1, 0, 0, 0, 0, 1],
      [0, 2, 1],
    );
    const hfH = world.createHeightfieldShape(2, 2, 1.5, 2.0, [0, 1, 2, 3]);

    expect(world.getShapeDescriptor(hullH)?.kind).toBe("convexHull");
    expect(world.getShapeDescriptor(meshH)?.kind).toBe("triangleMesh");
    expect(world.getShapeDescriptor(hfH)?.kind).toBe("heightfield");

    setFailNextShape();
    const failedH = world.createConvexHullShape([0, 0, 0]);
    expect(failedH).toBe(-1);
    expect(world.getShapeDescriptor(-1)).toBeUndefined();

    world.releaseShape(meshH);
    expect(world.getShapeDescriptor(meshH)).toBeUndefined();
    expect(world.getShapeDescriptor(hullH)).toBeDefined();

    world.setWater({ surfacePoint: { x: 0, y: 3, z: 0 }, density: 1000 });
    expect(world.waterPlane).not.toBeNull();
    expect(world.waterPlane?.surfacePoint.y).toBe(3);

    world.clear();
    expect(world.getShapeDescriptor(hullH)).toBeUndefined();
    expect(world.getShapeDescriptor(hfH)).toBeUndefined();
    expect(world.waterPlane).toBeNull();

    world.setWater({ surfacePoint: { x: 0, y: 1, z: 0 } });
    world.clearWater();
    expect(world.waterPlane).toBeNull();

    const h2 = world.createHeightfieldShape(2, 2, 1, 1, [0, 0, 0, 0]);
    world.destroy();
    expect(world.getShapeDescriptor(h2)).toBeUndefined();
  });

  test("Fixture exposes localQx/Qy/Qz/Qw, shapeHandle, and plane normal nx/ny/nz", () => {
    const { world } = createMockWorld();
    const s = Math.SQRT1_2;
    const body = world.createBody({
      id: 1,
      shape: C.SHAPES.PLANE,
      localQx: 0,
      localQy: s,
      localQz: 0,
      localQw: s,
      nx: 0.25,
      ny: 0.9,
      nz: -0.35,
      shapeHandle: 42,
    });
    const f = body.fixtures[0];
    expect(f.localQx).toBeCloseTo(0);
    expect(f.localQy).toBeCloseTo(s);
    expect(f.localQz).toBeCloseTo(0);
    expect(f.localQw).toBeCloseTo(s);
    expect(f.shapeHandle).toBe(42);
    expect(f.nx).toBeCloseTo(0.25);
    expect(f.ny).toBeCloseTo(0.9);
    expect(f.nz).toBeCloseTo(-0.35);
  });
});

describe("Phase E — Gearbox3DDebugRenderer", () => {
  test("builds real BufferGeometry for TRIANGLE_MESH, HEIGHTFIELD, and indexed/indexless CONVEX_HULL", () => {
    const { world } = createMockWorld();
    const { THREE, scene } = createMockThree();
    const debug = new Gearbox3DDebugRenderer(THREE, scene, world, {
      showWater: false,
      showJoints: false,
    });

    // 1. Triangle mesh
    const meshH = world.createTriangleMeshShape(
      [-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1],
      [0, 2, 1, 0, 3, 2],
    );
    world.createBody({
      id: 1,
      shape: C.SHAPES.TRIANGLE_MESH,
      shapeHandle: meshH,
    });

    // 2. Heightfield (rows=2, cols=3, cellSizeX=2, cellSizeZ=4)
    // halfX = 0.5 * 2 * 2 = 2, halfZ = 0.5 * 1 * 4 = 2
    const hfH = world.createHeightfieldShape(2, 3, 2, 4, [0, 1, 2, 3, 4, 5]);
    world.createBody({ id: 2, shape: C.SHAPES.HEIGHTFIELD, shapeHandle: hfH });

    // 3. Indexed convex hull (tetrahedron)
    const indexedHullH = world.createConvexHullShape(
      [0, 1, 0, -1, 0, -1, 1, 0, -1, 0, 0, 1],
      [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3],
    );
    world.createBody({
      id: 3,
      shape: C.SHAPES.CONVEX_HULL,
      shapeHandle: indexedHullH,
    });

    // 4. Indexless convex hull (regular octahedron)
    const octaHullH = world.createConvexHullShape([
      1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1,
    ]);
    world.createBody({
      id: 4,
      shape: C.SHAPES.CONVEX_HULL,
      shapeHandle: octaHullH,
    });

    // 5. Point shape
    world.createBody({ id: 5, shape: C.SHAPES.POINT });

    debug.sync(1.0);

    const root = scene.children[0];
    expect(root.children.length).toBe(5);

    // Triangle mesh geometry
    const triGeom = root.children[0].children[0].geometry;
    expect(triGeom.type).toBe("BufferGeometry");
    expect(Array.from(triGeom.attributes.position.array)).toEqual([
      -1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1,
    ]);
    expect(triGeom.index).toEqual([0, 2, 1, 0, 3, 2]);
    expect(triGeom.computeVertexNormals).toHaveBeenCalled();

    // Heightfield geometry matching HeightfieldData::sampleVertex & queryAabbTriangles
    const hfGeom = root.children[1].children[0].geometry;
    expect(hfGeom.type).toBe("BufferGeometry");
    expect(Array.from(hfGeom.attributes.position.array)).toEqual([
      -2, 0, -2, 0, 1, -2, 2, 2, -2, -2, 3, 2, 0, 4, 2, 2, 5, 2,
    ]);
    // 2 cells * 2 tris * 3 indices = 12 indices, CCW from +Y: (i00, i01, i10), (i10, i01, i11)
    expect(hfGeom.index).toEqual([0, 3, 1, 1, 3, 4, 1, 4, 2, 2, 4, 5]);
    expect(hfGeom.computeVertexNormals).toHaveBeenCalled();

    // Indexed convex hull
    const idxHullGeom = root.children[2].children[0].geometry;
    expect(idxHullGeom.type).toBe("BufferGeometry");
    expect(idxHullGeom.index).toEqual([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]);
    expect(idxHullGeom.computeVertexNormals).toHaveBeenCalled();

    // Indexless convex hull (octahedron -> 8 faces = 24 indices, outward normals)
    const octaGeom = root.children[3].children[0].geometry;
    expect(octaGeom.type).toBe("BufferGeometry");
    expect(octaGeom.index).not.toBeNull();
    expect(octaGeom.index.length).toBe(24);
    const verts = octaGeom.attributes.position.array;
    for (let t = 0; t < octaGeom.index.length; t += 3) {
      const ia = octaGeom.index[t] * 3;
      const ib = octaGeom.index[t + 1] * 3;
      const ic = octaGeom.index[t + 2] * 3;
      const ax = verts[ia],
        ay = verts[ia + 1],
        az = verts[ia + 2];
      const e1x = verts[ib] - ax,
        e1y = verts[ib + 1] - ay,
        e1z = verts[ib + 2] - az;
      const e2x = verts[ic] - ax,
        e2y = verts[ic + 1] - ay,
        e2z = verts[ic + 2] - az;
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      // Outward normal dotted with face vertex from origin (0,0,0) must be positive
      expect(nx * ax + ny * ay + nz * az).toBeGreaterThan(0);
    }
    expect(octaGeom.computeVertexNormals).toHaveBeenCalled();

    // Point shape -> small sphere r=0.08
    const ptGeom = root.children[4].children[0].geometry;
    expect(ptGeom.type).toBe("SphereGeometry");
    expect(ptGeom.r).toBeCloseTo(0.08);
  });

  test("falls back to BoxGeometry when BufferGeometry is absent from THREE", () => {
    const { world } = createMockWorld();
    const { THREE, scene } = createMockThree({ includeBufferGeometry: false });
    const debug = new Gearbox3DDebugRenderer(THREE, scene, world, {
      showWater: false,
      showJoints: false,
    });
    const meshH = world.createTriangleMeshShape(
      [0, 0, 0, 1, 0, 0, 0, 0, 1],
      [0, 2, 1],
    );
    world.createBody({
      id: 1,
      shape: C.SHAPES.TRIANGLE_MESH,
      shapeHandle: meshH,
    });
    debug.sync(1.0);
    const geom = scene.children[0].children[0].children[0].geometry;
    expect(geom.type).toBe("BoxGeometry");
  });

  test("applies fixture local quaternion and aligns tilted/antiparallel PLANE normals accurately", () => {
    const { world } = createMockWorld();
    const { THREE, scene } = createMockThree();
    const debug = new Gearbox3DDebugRenderer(THREE, scene, world, {
      showWater: false,
      showJoints: false,
    });

    const s45 = Math.SQRT1_2;
    // 1. Box fixture with 90 deg local rotation around Y
    world.createBody({
      id: 1,
      shape: C.SHAPES.BOX,
      localQx: 0,
      localQy: s45,
      localQz: 0,
      localQw: s45,
    });

    // 2. Horizontal plane (0, 1, 0)
    world.createBody({
      id: 2,
      type: C.BODY_TYPES.FIXED_OBJECT,
      shape: C.SHAPES.PLANE,
      nx: 0,
      ny: 1,
      nz: 0,
    });

    // 3. Tilted plane (sin 20 deg, cos 20 deg, 0)
    const rad20 = (20 * Math.PI) / 180;
    const tx = Math.sin(rad20);
    const ty = Math.cos(rad20);
    world.createBody({
      id: 3,
      type: C.BODY_TYPES.FIXED_OBJECT,
      shape: C.SHAPES.PLANE,
      nx: tx,
      ny: ty,
      nz: 0,
    });

    // 4. Antiparallel plane (0, 0, -1)
    world.createBody({
      id: 4,
      type: C.BODY_TYPES.FIXED_OBJECT,
      shape: C.SHAPES.PLANE,
      nx: 0,
      ny: 0,
      nz: -1,
    });

    // 5. Tilted plane composed with local 90 deg rotation around Y
    world.createBody({
      id: 5,
      type: C.BODY_TYPES.FIXED_OBJECT,
      shape: C.SHAPES.PLANE,
      localQx: 0,
      localQy: s45,
      localQz: 0,
      localQw: s45,
      nx: 1,
      ny: 0,
      nz: 0,
    });

    debug.sync(1.0);
    const root = scene.children[0];

    // Box local quaternion applied
    const boxMesh = root.children[0].children[0];
    expect(boxMesh.quaternion.x).toBeCloseTo(0);
    expect(boxMesh.quaternion.y).toBeCloseTo(s45);
    expect(boxMesh.quaternion.z).toBeCloseTo(0);
    expect(boxMesh.quaternion.w).toBeCloseTo(s45);

    // Horizontal plane normal rotates (0,0,1) -> (0,1,0)
    const horizNormal = rotateVecByQuat(
      root.children[1].children[0].quaternion,
      { x: 0, y: 0, z: 1 },
    );
    expect(horizNormal.x).toBeCloseTo(0, 5);
    expect(horizNormal.y).toBeCloseTo(1, 5);
    expect(horizNormal.z).toBeCloseTo(0, 5);

    // Tilted plane rotates (0,0,1) -> (sin 20, cos 20, 0)
    const tiltedNormal = rotateVecByQuat(
      root.children[2].children[0].quaternion,
      { x: 0, y: 0, z: 1 },
    );
    expect(tiltedNormal.x).toBeCloseTo(tx, 5);
    expect(tiltedNormal.y).toBeCloseTo(ty, 5);
    expect(tiltedNormal.z).toBeCloseTo(0, 5);

    // Antiparallel plane rotates (0,0,1) -> (0,0,-1)
    const antiNormal = rotateVecByQuat(
      root.children[3].children[0].quaternion,
      { x: 0, y: 0, z: 1 },
    );
    expect(antiNormal.x).toBeCloseTo(0, 5);
    expect(antiNormal.y).toBeCloseTo(0, 5);
    expect(antiNormal.z).toBeCloseTo(-1, 5);

    // Composed localQ (90 deg Y) * planeNormal (1,0,0) -> (0,0,-1)
    const composedNormal = rotateVecByQuat(
      root.children[4].children[0].quaternion,
      { x: 0, y: 0, z: 1 },
    );
    expect(composedNormal.x).toBeCloseTo(0, 5);
    expect(composedNormal.y).toBeCloseTo(0, 5);
    expect(composedNormal.z).toBeCloseTo(-1, 5);
  });

  test("uses shortest-path quaternion slerp in sync(alpha), including antipodal -q", () => {
    const { world, setBodyF } = createMockWorld();
    const { THREE, scene } = createMockThree();
    const debug = new Gearbox3DDebugRenderer(THREE, scene, world, {
      showWater: false,
      showJoints: false,
    });

    const body = world.createBody({
      id: 1,
      x: 0,
      y: 0,
      z: 0,
      shape: C.SHAPES.BOX,
    });
    // Set prev = identity, curr = +90 deg around Y (represented as antipodal -q!)
    const half90 = Math.PI / 4;
    setBodyF(body.index, C.BODY_PREV_QX_OFFSET, 0);
    setBodyF(body.index, C.BODY_PREV_QY_OFFSET, 0);
    setBodyF(body.index, C.BODY_PREV_QZ_OFFSET, 0);
    setBodyF(body.index, C.BODY_PREV_QW_OFFSET, 1);

    setBodyF(body.index, C.BODY_X_OFFSET, 10);
    setBodyF(body.index, C.BODY_QX_OFFSET, 0);
    setBodyF(body.index, C.BODY_QY_OFFSET, -Math.sin(half90));
    setBodyF(body.index, C.BODY_QZ_OFFSET, 0);
    setBodyF(body.index, C.BODY_QW_OFFSET, -Math.cos(half90));

    debug.sync(0.5);

    const group = scene.children[0].children[0];
    expect(group.position.x).toBeCloseTo(5.0, 5);

    // Shortest-path halfway rotation must be +45 deg around Y
    const rotatedX = rotateVecByQuat(group.quaternion, { x: 1, y: 0, z: 0 });
    expect(rotatedX.x).toBeCloseTo(Math.SQRT1_2, 4);
    expect(rotatedX.y).toBeCloseTo(0, 4);
    expect(rotatedX.z).toBeCloseTo(-Math.SQRT1_2, 4);
    const norm = Math.hypot(
      group.quaternion.x,
      group.quaternion.y,
      group.quaternion.z,
      group.quaternion.w,
    );
    expect(norm).toBeCloseTo(1.0, 5);
  });

  test("renders, updates, and removes water plane overlay based on world.waterPlane", () => {
    const { world } = createMockWorld();
    const { THREE, scene } = createMockThree();
    const debug = new Gearbox3DDebugRenderer(THREE, scene, world);

    debug.sync(1.0);
    const root = scene.children[0];
    expect(root.children.length).toBe(0);

    world.setWater({
      surfacePoint: { x: 1, y: 2.5, z: -3 },
      normal: { x: 0, y: 1, z: 0 },
    });
    debug.sync(1.0);

    const waterMesh = root.children.find(
      (c: any) => c.geometry?.type === "PlaneGeometry",
    );
    expect(waterMesh).toBeDefined();
    expect(waterMesh.position.x).toBeCloseTo(1);
    expect(waterMesh.position.y).toBeCloseTo(2.5);
    expect(waterMesh.position.z).toBeCloseTo(-3);
    expect(waterMesh.material.params.transparent).toBe(true);
    expect(waterMesh.material.params.side).toBe(THREE.DoubleSide);
    const wn = rotateVecByQuat(waterMesh.quaternion, { x: 0, y: 0, z: 1 });
    expect(wn.y).toBeCloseTo(1, 5);

    world.clearWater();
    debug.sync(1.0);
    expect(root.children.includes(waterMesh)).toBe(false);
    expect(waterMesh.geometry.dispose).toHaveBeenCalled();
    expect(waterMesh.material.dispose).toHaveBeenCalled();
  });

  test("renders, updates, and removes joint line overlays for anchor-based joints", () => {
    const { world, setBodyF } = createMockWorld();
    const { THREE, scene } = createMockThree();
    const debug = new Gearbox3DDebugRenderer(THREE, scene, world, {
      showWater: false,
    });

    const bodyA = world.createBody({
      id: 1,
      x: 0,
      y: 5,
      z: 0,
      shape: C.SHAPES.SPHERE,
    });
    const bodyB = world.createBody({
      id: 2,
      x: 3,
      y: 5,
      z: 0,
      shape: C.SHAPES.SPHERE,
    });
    const jDist = world.createDistanceJoint(bodyA, bodyB, {
      id: 100,
      anchorA: { x: 0, y: 0, z: 0 },
      anchorB: { x: 0, y: 1, z: 0 },
    });
    const jHinge = world.createHingeJoint(bodyA, bodyB, {
      id: 101,
      anchorA: { x: 1, y: 0, z: 0 },
      anchorB: { x: -1, y: 0, z: 0 },
    });
    // GearJoint has no anchors and should be ignored by the joint line overlay
    world.createGearJoint(jHinge, jHinge, { id: 102, ratio: 1 });

    debug.sync(1.0);
    const root = scene.children[0];
    const lines = root.children.find((c: any) => c.type === "LineSegments");
    expect(lines).toBeDefined();
    const posArr = Array.from(lines.geometry.attributes.position.array);
    // 2 anchored joints -> 12 floats
    expect(posArr.length).toBe(12);
    expect(posArr.slice(0, 6)).toEqual([0, 5, 0, 3, 6, 0]);
    expect(posArr.slice(6, 12)).toEqual([1, 5, 0, 2, 5, 0]);

    // Move bodyB and re-sync
    setBodyF(bodyB.index, C.BODY_Y_OFFSET, 8);
    debug.sync(1.0);
    const updatedArr = Array.from(lines.geometry.attributes.position.array);
    expect(updatedArr.slice(0, 6)).toEqual([0, 5, 0, 3, 9, 0]);

    // Remove joints and verify cleanup
    world.removeJoint(jDist.id!);
    world.removeJoint(jHinge.id!);
    debug.sync(1.0);
    expect(root.children.includes(lines)).toBe(false);
    expect(lines.geometry.dispose).toHaveBeenCalled();
  });

  test("respects showWater=false, showJoints=false, near-identity slerp, and dispose() cleanup", () => {
    const { world, setBodyF } = createMockWorld();
    const { THREE, scene } = createMockThree();
    const debug = new Gearbox3DDebugRenderer(THREE, scene, world, {
      showWater: false,
      showJoints: false,
    });

    const a = world.createBody({
      id: 1,
      x: 0,
      y: 1,
      z: 0,
      shape: C.SHAPES.SPHERE,
    });
    const b = world.createBody({
      id: 2,
      x: 2,
      y: 1,
      z: 0,
      shape: C.SHAPES.SPHERE,
    });
    world.setWater({ surfacePoint: { x: 0, y: 1, z: 0 } });
    world.createDistanceJoint(a, b, { id: 50 });

    // Very small rotation (dot > 0.9995) exercises linear blend + renormalize path
    const eps = 0.005;
    setBodyF(a.index, C.BODY_QX_OFFSET, Math.sin(eps));
    setBodyF(a.index, C.BODY_QW_OFFSET, Math.cos(eps));
    debug.sync(0.5);

    const root = scene.children[0];
    expect(
      root.children.some((c: any) => c.name === "Gearbox3DWaterPlane"),
    ).toBe(false);
    expect(
      root.children.some((c: any) => c.name === "Gearbox3DJointLines"),
    ).toBe(false);
    const q = root.children[0].quaternion;
    expect(Math.hypot(q.x, q.y, q.z, q.w)).toBeCloseTo(1.0, 5);
    expect(q.x).toBeCloseTo(Math.sin(eps * 0.5), 4);

    debug.dispose();
    expect(scene.children.length).toBe(0);
  });

  test("replaces visuals after world.clear() even when internalIds reset to 1, 2, ...", () => {
    const { world } = createMockWorld();
    const { THREE, scene } = createMockThree();
    const debug = new Gearbox3DDebugRenderer(THREE, scene, world);

    // Scene 1: Plane (internalId=1) + Box (internalId=2)
    world.createBody({
      id: 1,
      type: C.BODY_TYPES.FIXED_OBJECT,
      shape: C.SHAPES.PLANE,
      nx: 0,
      ny: 1,
      nz: 0,
    });
    world.createBody({
      id: 10,
      shape: C.SHAPES.BOX,
      width: 1,
      height: 1,
      depth: 1,
    });
    debug.sync(1.0);

    const root = scene.children[0];
    expect(root.children.length).toBe(2);
    const oldPlaneMesh = root.children[0].children[0];
    const oldBoxMesh = root.children[1].children[0];
    expect(oldPlaneMesh.geometry.type).toBe("PlaneGeometry");
    expect(oldBoxMesh.geometry.type).toBe("BoxGeometry");

    // Clear world -> resets nextInternalBodyId & nextInternalFixtureId back to 1
    world.clear();

    // Scene 2: Heightfield (internalId=1) + Sphere (internalId=2)
    const hfHandle = world.createHeightfieldShape(2, 2, 2, 2, [0, 1, 0, 1]);
    world.createBody({
      id: 1,
      type: C.BODY_TYPES.FIXED_OBJECT,
      shape: C.SHAPES.HEIGHTFIELD,
      shapeHandle: hfHandle,
    });
    world.createBody({
      id: 2,
      shape: C.SHAPES.SPHERE,
      radius: 0.75,
    });
    debug.sync(1.0);

    // Old meshes MUST have been disposed and replaced with the new scene's geometries
    expect(oldPlaneMesh.geometry.dispose).toHaveBeenCalled();
    expect(oldBoxMesh.geometry.dispose).toHaveBeenCalled();
    expect(root.children.length).toBe(2);
    const geomTypes = root.children.map(
      (g: any) => g.children[0].geometry.type,
    );
    expect(geomTypes).toContain("BufferGeometry");
    expect(geomTypes).toContain("SphereGeometry");
    expect(geomTypes).not.toContain("PlaneGeometry");
    expect(geomTypes).not.toContain("BoxGeometry");
  });
});
