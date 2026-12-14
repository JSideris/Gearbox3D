import * as C from "../src/constants";
import { World } from "../src/world";
import type { CppWorld } from "../src/wasm-types";

function createDiagnosticMockWorld() {
  const bodyFloats = new Float32Array(C.MAX_BODIES * C.BODY_SIZE_F);
  const bodyInts = new Int32Array(C.MAX_BODIES * C.BODY_SIZE_I);
  const fixtureFloats = new Float32Array(C.MAX_FIXTURES * C.FIXTURE_SIZE_F);
  const fixtureInts = new Int32Array(C.MAX_FIXTURES * C.FIXTURE_SIZE_I);

  let bodyCount = 0;
  let enabled = false;
  const diagHeader = new Int32Array([0, 0]);
  let contactInts: Int32Array = new Int32Array(0);
  let contactFloats: Float32Array = new Float32Array(0);
  let islandInts: Int32Array = new Int32Array(0);
  let bvhInts: Int32Array = new Int32Array(0);
  let bvhFloats: Float32Array = new Float32Array(0);
  let inertiaInts: Int32Array = new Int32Array(0);
  let inertiaFloats: Float32Array = new Float32Array(0);
  let aeroInts: Int32Array = new Int32Array(0);
  let aeroFloats: Float32Array = new Float32Array(0);
  let buoyancyInts: Int32Array = new Int32Array(0);
  let buoyancyFloats: Float32Array = new Float32Array(0);

  const mock: Partial<CppWorld> = {
    getLiveBodyFloatData: () => bodyFloats,
    getLiveBodyIntData: () => bodyInts,
    getLiveFixtureFloatData: () => fixtureFloats,
    getLiveFixtureIntData: () => fixtureInts,
    getEventData: () => new Float32Array(0),
    getEventCount: () => 0,
    createBody: (internalId: number, opts: any) => {
      const idx = bodyCount++;
      bodyInts[C.BODY_ID_OFFSET * C.MAX_BODIES + idx] = internalId;
      bodyInts[C.BODY_TYPE_OFFSET * C.MAX_BODIES + idx] = opts.type ?? 0;
      bodyFloats[C.BODY_X_OFFSET * C.MAX_BODIES + idx] = opts.x ?? 0;
      bodyFloats[C.BODY_Y_OFFSET * C.MAX_BODIES + idx] = opts.y ?? 0;
      bodyFloats[C.BODY_Z_OFFSET * C.MAX_BODIES + idx] = opts.z ?? 0;
      bodyFloats[C.BODY_QW_OFFSET * C.MAX_BODIES + idx] = 1;
      bodyFloats[C.BODY_INV_IX_OFFSET * C.MAX_BODIES + idx] = 0.25;
      bodyFloats[C.BODY_INV_IY_OFFSET * C.MAX_BODIES + idx] = 0.5;
      bodyFloats[C.BODY_INV_IZ_OFFSET * C.MAX_BODIES + idx] = 1.0;
      bodyFloats[C.BODY_W_INV_IXX_OFFSET * C.MAX_BODIES + idx] = 0.25;
      bodyFloats[C.BODY_W_INV_IYY_OFFSET * C.MAX_BODIES + idx] = 0.5;
      bodyFloats[C.BODY_W_INV_IZZ_OFFSET * C.MAX_BODIES + idx] = 1.0;
      bodyFloats[C.BODY_W_INV_IXY_OFFSET * C.MAX_BODIES + idx] = 0.01;
      bodyFloats[C.BODY_W_INV_IXZ_OFFSET * C.MAX_BODIES + idx] = 0.02;
      bodyFloats[C.BODY_W_INV_IYZ_OFFSET * C.MAX_BODIES + idx] = 0.03;
      return idx;
    },
    getBodyCount: () => bodyCount,
    getFixtureCount: () => 0,
    setDiagnosticsEnabled: (v: boolean) => {
      enabled = v;
      diagHeader[1] = v ? 1 : 0;
      diagHeader[0]++;
    },
    getDiagnosticsEnabled: () => enabled,
    collectContactDiagnostics: () => (enabled ? contactInts.length / 5 : 0),
    collectIslandDiagnostics: () => (enabled ? islandInts.length / 4 : 0),
    collectBvhDiagnostics: () => (enabled ? bvhInts.length / 6 : 0),
    collectInertiaDiagnostics: () => (enabled ? inertiaInts.length : 0),
    getAeroDiagnosticCount: () => (enabled ? aeroInts.length / 2 : 0),
    getBuoyancyDiagnosticCount: () => (enabled ? buoyancyInts.length : 0),
    getDiagHeader: () => diagHeader,
    getDiagContactIntsView: () => contactInts,
    getDiagContactFloatsView: () => contactFloats,
    getDiagIslandIntsView: () => islandInts,
    getDiagBvhIntsView: () => bvhInts,
    getDiagBvhFloatsView: () => bvhFloats,
    getDiagInertiaIntsView: () => inertiaInts,
    getDiagInertiaFloatsView: () => inertiaFloats,
    getDiagAeroIntsView: () => aeroInts,
    getDiagAeroFloatsView: () => aeroFloats,
    getDiagBuoyancyIntsView: () => buoyancyInts,
    getDiagBuoyancyFloatsView: () => buoyancyFloats,
    clear: () => {},
    step: () => {},
    delete: () => {},
  };

  return {
    mock: mock as CppWorld,
    setBuffers: (next: {
      contactInts?: Int32Array;
      contactFloats?: Float32Array;
      islandInts?: Int32Array;
      bvhInts?: Int32Array;
      bvhFloats?: Float32Array;
      inertiaInts?: Int32Array;
      inertiaFloats?: Float32Array;
      aeroInts?: Int32Array;
      aeroFloats?: Float32Array;
      buoyancyInts?: Int32Array;
      buoyancyFloats?: Float32Array;
    }) => {
      if (next.contactInts) contactInts = next.contactInts;
      if (next.contactFloats) contactFloats = next.contactFloats;
      if (next.islandInts) islandInts = next.islandInts;
      if (next.bvhInts) bvhInts = next.bvhInts;
      if (next.bvhFloats) bvhFloats = next.bvhFloats;
      if (next.inertiaInts) inertiaInts = next.inertiaInts;
      if (next.inertiaFloats) inertiaFloats = next.inertiaFloats;
      if (next.aeroInts) aeroInts = next.aeroInts;
      if (next.aeroFloats) aeroFloats = next.aeroFloats;
      if (next.buoyancyInts) buoyancyInts = next.buoyancyInts;
      if (next.buoyancyFloats) buoyancyFloats = next.buoyancyFloats;
      diagHeader[0]++;
    },
  };
}

describe("World opt-in diagnostics & Body inertia getters", () => {
  test("returns empty arrays when disabled and maps internal IDs to external IDs when enabled", () => {
    const { mock, setBuffers } = createDiagnosticMockWorld();
    const world = new World(mock);

    const b1 = world.createBody({ id: 100, x: 1, y: 2, z: 3 });
    const b2 = world.createBody({ id: 200, x: 4, y: 5, z: 6 });

    // Body SoA inertia getters
    expect(b1.localInverseInertia).toEqual({ x: 0.25, y: 0.5, z: 1.0 });
    expect(b1.worldInverseInertia).toEqual({
      xx: 0.25,
      yy: 0.5,
      zz: 1.0,
      xy: expect.closeTo(0.01, 5),
      xz: expect.closeTo(0.02, 5),
      yz: expect.closeTo(0.03, 5),
    });

    // Disabled by default
    expect(world.getDiagnosticsEnabled()).toBe(false);
    expect(world.getDiagnosticContacts()).toEqual([]);
    expect(world.getDiagnosticIslands()).toEqual([]);
    expect(world.getDiagnosticBvhNodes()).toEqual([]);
    expect(world.getDiagnosticInertiaAxes()).toEqual([]);
    expect(world.getDiagnosticAerodynamics()).toEqual([]);
    expect(world.getDiagnosticBuoyancy()).toEqual([]);

    // Enable diagnostics and populate buffers
    world.setDiagnosticsEnabled(true);
    expect(world.getDiagnosticsEnabled()).toBe(true);

    setBuffers({
      contactInts: new Int32Array([b1.internalId, b2.internalId, 11, 12, 42]),
      contactFloats: new Float32Array([
        1, 2, 3, 0, 1, 0, 0.02, 4.5, 0.1, -0.2, 1, 0, 0, 0, 0, 1,
      ]),
      islandInts: new Int32Array([
        b1.internalId,
        0,
        0,
        2,
        b2.internalId,
        0,
        1,
        2,
      ]),
      bvhInts: new Int32Array([0, 0, 1, 0, -1, -1, 1, 1, 0, 1, b1.internalId, 7]),
      bvhFloats: new Float32Array([-5, -5, -5, 5, 5, 5, 0, 1, 2, 2, 3, 4]),
      inertiaInts: new Int32Array([b1.internalId]),
      inertiaFloats: new Float32Array([
        1, 2, 3, 2.5, 1, 0, 0, 4, 0, 1, 0, 2, 0, 0, 1, 1,
      ]),
      aeroInts: new Int32Array([b1.internalId, 2]),
      aeroFloats: new Float32Array([
        1, 2, 3, 0, 15, 0, -2, 0, 0, 10, 0, 0, 0.12, 0.85, 0.04, 1.5,
      ]),
      buoyancyInts: new Int32Array([b2.internalId]),
      buoyancyFloats: new Float32Array([
        0.5, 0.6, 4, 4.8, 6, 0, 4905, 0, 12, 0, -5, -3, -1, 0,
      ]),
    });

    const contacts = world.getDiagnosticContacts();
    expect(contacts).toHaveLength(1);
    expect(contacts[0].bodyIdA).toBe(100);
    expect(contacts[0].bodyIdB).toBe(200);
    expect(contacts[0].depth).toBeCloseTo(0.02, 5);
    expect(contacts[0].normalImpulse).toBeCloseTo(4.5, 5);

    const islands = world.getDiagnosticIslands();
    expect(islands).toHaveLength(2);
    expect(islands[0]).toMatchObject({
      bodyId: 100,
      islandIndex: 0,
      isSleeping: false,
      islandBodyCount: 2,
    });
    expect(islands[1]).toMatchObject({
      bodyId: 200,
      isSleeping: true,
    });

    const bvh = world.getDiagnosticBvhNodes();
    expect(bvh).toHaveLength(2);
    expect(bvh[0].isLeaf).toBe(false);
    expect(bvh[0].bodyId).toBeNull();
    expect(bvh[1].isLeaf).toBe(true);
    expect(bvh[1].bodyId).toBe(100);

    const inertia = world.getDiagnosticInertiaAxes();
    expect(inertia).toHaveLength(1);
    expect(inertia[0].bodyId).toBe(100);
    expect(inertia[0].moments).toEqual([4, 2, 1]);

    const aero = world.getDiagnosticAerodynamics();
    expect(aero).toHaveLength(1);
    expect(aero[0].bodyId).toBe(100);
    expect(aero[0].kind).toBe("liftingSurface");
    expect(aero[0].cl).toBeCloseTo(0.85, 5);

    const buoy = world.getDiagnosticBuoyancy();
    expect(buoy).toHaveLength(1);
    expect(buoy[0].bodyId).toBe(200);
    expect(buoy[0].buoyantForce.y).toBeCloseTo(4905, 3);
  });

  test("degrades gracefully on legacy mock worlds lacking diagnostic methods", () => {
    const legacyMock: Partial<CppWorld> = {
      getLiveBodyFloatData: () => new Float32Array(C.MAX_BODIES * C.BODY_SIZE_F),
      getLiveBodyIntData: () => new Int32Array(C.MAX_BODIES * C.BODY_SIZE_I),
      getLiveFixtureFloatData: () =>
        new Float32Array(C.MAX_FIXTURES * C.FIXTURE_SIZE_F),
      getLiveFixtureIntData: () =>
        new Int32Array(C.MAX_FIXTURES * C.FIXTURE_SIZE_I),
      getEventData: () => new Float32Array(0),
      getEventCount: () => 0,
    };
    const world = new World(legacyMock as CppWorld);
    world.setDiagnosticsEnabled(true);
    expect(world.getDiagnosticsEnabled()).toBe(false);
    expect(world.getDiagnosticContacts()).toEqual([]);
    expect(world.getDiagnosticIslands()).toEqual([]);
    expect(world.getDiagnosticBvhNodes()).toEqual([]);
    expect(world.getDiagnosticInertiaAxes()).toEqual([]);
    expect(world.getDiagnosticAerodynamics()).toEqual([]);
    expect(world.getDiagnosticBuoyancy()).toEqual([]);
  });
});
