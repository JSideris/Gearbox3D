import {
  FIXTURE_ID_OFFSET,
  FIXTURE_SHAPE_OFFSET,
  FIXTURE_CATEGORY_BITS_OFFSET,
  FIXTURE_MASK_BITS_OFFSET,
  FIXTURE_FLAGS_OFFSET,
  FIXTURE_SHAPE_HANDLE_OFFSET,
  FIXTURE_LOCAL_X_OFFSET,
  FIXTURE_LOCAL_Y_OFFSET,
  FIXTURE_LOCAL_Z_OFFSET,
  FIXTURE_LOCAL_QX_OFFSET,
  FIXTURE_LOCAL_QY_OFFSET,
  FIXTURE_LOCAL_QZ_OFFSET,
  FIXTURE_LOCAL_QW_OFFSET,
  FIXTURE_RADIUS_OFFSET,
  FIXTURE_HX_OFFSET,
  FIXTURE_HY_OFFSET,
  FIXTURE_HZ_OFFSET,
  FIXTURE_HALF_HEIGHT_OFFSET,
  FIXTURE_RESTITUTION_OFFSET,
  FIXTURE_S_FRICTION_OFFSET,
  FIXTURE_K_FRICTION_OFFSET,
  FIXTURE_DENSITY_OFFSET,
  FIXTURE_AX1_OFFSET,
  FIXTURE_AY1_OFFSET,
  FIXTURE_AZ1_OFFSET,
  FIXTURE_AX2_OFFSET,
  FIXTURE_AY2_OFFSET,
  FIXTURE_AZ2_OFFSET,
  FIXTURE_EXTRA_0_OFFSET,
  FIXTURE_EXTRA_1_OFFSET,
  FIXTURE_EXTRA_2_OFFSET,
  FIXTURE_FLAGS,
  MAX_FIXTURES,
} from "./constants.js";
import { RowView } from "./BufferAccessor.js";
import type { Body } from "./Body.js";
import type { FixtureOptions } from "./types.js";
import { JS_OVERHEAD } from "./MemoryEstimator.js";

export class Fixture {
  body: Body;
  _externalId: number | undefined;
  internalId: number;
  index: number;

  private floats: RowView<Float32Array>;
  private ints: RowView<Int32Array>;

  constructor(
    index: number,
    body: Body,
    internalId: number,
    externalId: number | undefined,
  ) {
    this.index = index;
    this.body = body;
    this.internalId = internalId;
    this._externalId = externalId;

    this.floats = new RowView(
      () => this.body.world.liveFixtureFloatData,
      MAX_FIXTURES,
      () => this.index,
    );
    this.ints = new RowView(
      () => this.body.world.liveFixtureIntData,
      MAX_FIXTURES,
      () => this.index,
    );
  }

  /** @internal */
  static create(body: Body, options: FixtureOptions): Fixture {
    const world = body.world;
    const idToUse = world.getNextInternalFixtureId();
    const fIndex = world.world.createFixture(
      body.internalId,
      idToUse,
      options,
      true,
    );
    world.refreshViews();
    const internalId = world.fixtureInts.get(fIndex, FIXTURE_ID_OFFSET);
    const fixture = new Fixture(fIndex, body, internalId, options.id);
    body.fixtures.push(fixture);
    world.fixturesByInternalId[internalId] = fixture;
    if (options.id !== undefined) {
      world.fixturesById[options.id] = fixture;
    }
    return fixture;
  }

  private get cppFixture() {
    return this.body.world.world.getFixture(this.internalId);
  }

  getLoads() {
    return this.body.world
      .getLoads()
      .filter((row) => row.internalFixtureId === this.internalId);
  }

  /** Filter the last step's live samples by internal fixture identity. */
  getContacts() {
    return this.body.world
      .getContacts()
      .filter(
        (c) =>
          c.internalFixtureIdA === this.internalId ||
          c.internalFixtureIdB === this.internalId,
      );
  }

  get id() {
    return this._externalId;
  }
  get shape() {
    return this.ints.get(FIXTURE_SHAPE_OFFSET);
  }
  get categoryBits() {
    return this.ints.get(FIXTURE_CATEGORY_BITS_OFFSET) >>> 0;
  }
  set categoryBits(bits: number) {
    this.cppFixture?.setCategoryBits(bits >>> 0);
  }
  get maskBits() {
    return this.ints.get(FIXTURE_MASK_BITS_OFFSET) >>> 0;
  }
  set maskBits(bits: number) {
    this.cppFixture?.setMaskBits(bits >>> 0);
  }
  get flags() {
    return this.ints.get(FIXTURE_FLAGS_OFFSET);
  }
  get isSensor() {
    return (this.flags & FIXTURE_FLAGS.IS_SENSOR) !== 0;
  }
  set isSensor(v: boolean) {
    this.cppFixture?.setSensor(v);
  }

  get localX() {
    return this.floats.get(FIXTURE_LOCAL_X_OFFSET);
  }
  get localY() {
    return this.floats.get(FIXTURE_LOCAL_Y_OFFSET);
  }
  get localZ() {
    return this.floats.get(FIXTURE_LOCAL_Z_OFFSET);
  }
  get localQx() {
    return this.floats.get(FIXTURE_LOCAL_QX_OFFSET);
  }
  get localQy() {
    return this.floats.get(FIXTURE_LOCAL_QY_OFFSET);
  }
  get localQz() {
    return this.floats.get(FIXTURE_LOCAL_QZ_OFFSET);
  }
  get localQw() {
    return this.floats.get(FIXTURE_LOCAL_QW_OFFSET);
  }
  get shapeHandle() {
    return this.ints.get(FIXTURE_SHAPE_HANDLE_OFFSET);
  }
  get nx() {
    return this.floats.get(FIXTURE_EXTRA_0_OFFSET);
  }
  get ny() {
    return this.floats.get(FIXTURE_EXTRA_1_OFFSET);
  }
  get nz() {
    return this.floats.get(FIXTURE_EXTRA_2_OFFSET);
  }

  get radius() {
    return this.floats.get(FIXTURE_RADIUS_OFFSET);
  }
  get halfHeight() {
    return this.floats.get(FIXTURE_HALF_HEIGHT_OFFSET);
  }
  get hx() {
    return this.floats.get(FIXTURE_HX_OFFSET);
  }
  get hy() {
    return this.floats.get(FIXTURE_HY_OFFSET);
  }
  get hz() {
    return this.floats.get(FIXTURE_HZ_OFFSET);
  }

  get restitution() {
    return this.floats.get(FIXTURE_RESTITUTION_OFFSET);
  }
  set restitution(v: number) {
    this.floats.set(FIXTURE_RESTITUTION_OFFSET, v);
  }
  get sFriction() {
    return this.floats.get(FIXTURE_S_FRICTION_OFFSET);
  }
  set sFriction(v: number) {
    this.floats.set(FIXTURE_S_FRICTION_OFFSET, v);
  }
  get kFriction() {
    return this.floats.get(FIXTURE_K_FRICTION_OFFSET);
  }
  set kFriction(v: number) {
    this.floats.set(FIXTURE_K_FRICTION_OFFSET, v);
  }
  get density() {
    return this.floats.get(FIXTURE_DENSITY_OFFSET);
  }
  set density(v: number) {
    this.cppFixture?.setDensity(v);
  }

  get aabb() {
    return {
      minX: this.floats.get(FIXTURE_AX1_OFFSET),
      minY: this.floats.get(FIXTURE_AY1_OFFSET),
      minZ: this.floats.get(FIXTURE_AZ1_OFFSET),
      maxX: this.floats.get(FIXTURE_AX2_OFFSET),
      maxY: this.floats.get(FIXTURE_AY2_OFFSET),
      maxZ: this.floats.get(FIXTURE_AZ2_OFFSET),
    };
  }

  testPoint(x: number, y: number, z: number): boolean {
    return this.cppFixture?.testPoint(x, y, z) ?? false;
  }

  getMemoryUsage(): number {
    return JS_OVERHEAD.OBJECT_BASE + JS_OVERHEAD.ROW_VIEW * 2;
  }
}
