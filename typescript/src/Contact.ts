import type { World } from "./world.js";
import type { Vec3Like } from "./types.js";

// Mirror cpp/include/contact-reports.h. Each row represents one point in
// one solve, preserving changes in direction and transient impacts.
const INT_STRIDE = 7;
const FLOAT_STRIDE = 18;

class ContactVector {
  constructor(
    private stream: ContactStream,
    private index: number,
  ) {}
  get x() {
    return this.stream.floats[this.index];
  }
  get y() {
    return this.stream.floats[this.index + 1];
  }
  get z() {
    return this.stream.floats[this.index + 2];
  }
}

/** Live, read-only WASM view. Copy values you need before the next step or world mutation. */
export class Contact {
  readonly point: Readonly<Vec3Like>;
  readonly normal: Readonly<Vec3Like>;
  readonly tangent1: Readonly<Vec3Like>;
  readonly tangent2: Readonly<Vec3Like>;
  private i: number;
  private f: number;

  /** @internal */
  constructor(
    private stream: ContactStream,
    index: number,
  ) {
    this.i = index * INT_STRIDE;
    this.f = index * FLOAT_STRIDE;
    this.point = new ContactVector(stream, this.f);
    this.normal = new ContactVector(stream, this.f + 3);
    this.tangent1 = new ContactVector(stream, this.f + 10);
    this.tangent2 = new ContactVector(stream, this.f + 13);
  }

  get internalBodyIdA() {
    return this.stream.ints[this.i];
  }
  get internalBodyIdB() {
    return this.stream.ints[this.i + 1];
  }
  get internalFixtureIdA() {
    return this.stream.ints[this.i + 2];
  }
  get internalFixtureIdB() {
    return this.stream.ints[this.i + 3];
  }
  get bodyIdA() {
    return (
      this.stream.world.bodiesByInternalId[this.internalBodyIdA]?.id ??
      this.internalBodyIdA
    );
  }
  get bodyIdB() {
    return (
      this.stream.world.bodiesByInternalId[this.internalBodyIdB]?.id ??
      this.internalBodyIdB
    );
  }
  get fixtureIdA() {
    return (
      this.stream.world.fixturesByInternalId[this.internalFixtureIdA]?.id ??
      this.internalFixtureIdA
    );
  }
  get fixtureIdB() {
    return (
      this.stream.world.fixturesByInternalId[this.internalFixtureIdB]?.id ??
      this.internalFixtureIdB
    );
  }
  get contactKey() {
    return this.stream.ints[this.i + 4] >>> 0;
  }
  get substep() {
    return this.stream.ints[this.i + 5];
  }
  get isSensor() {
    return !!this.stream.ints[this.i + 6];
  }
  get depth() {
    return this.stream.floats[this.f + 6];
  }
  get normalImpulse() {
    return this.stream.floats[this.f + 7];
  }
  get tangentImpulse1() {
    return this.stream.floats[this.f + 8];
  }
  get tangentImpulse2() {
    return this.stream.floats[this.f + 9];
  }
  /** Pre-solve closing speed along the normal, including angular motion. */
  get impactSpeed() {
    return this.stream.floats[this.f + 16];
  }
  /** Total for this fixture pair over the step. Repeated on each row, do not sum. */
  get pairNormalImpulse() {
    return this.stream.floats[this.f + 17];
  }
}

/** @internal */
export class ContactStream {
  private ids: Int32Array = new Int32Array(0);
  private values: Float32Array = new Float32Array(0);
  private pool: Contact[] = [];
  private rows: Contact[] = [];

  constructor(readonly world: World) {}

  // A heap growth can detach both buffers between consecutive property reads.
  get ints() {
    if (!this.ids.byteLength) this.ids = this.world.world.getContactIntsView();
    return this.ids;
  }
  get floats() {
    if (!this.values.byteLength)
      this.values = this.world.world.getContactFloatsView();
    return this.values;
  }

  read(): readonly Contact[] {
    if (!this.world.getContactReportingEnabled()) {
      this.rows.length = 0;
      return this.rows;
    }
    this.ids = this.world.world.getContactIntsView();
    this.values = this.world.world.getContactFloatsView();
    const count = this.ids.length / INT_STRIDE;
    while (this.pool.length < count)
      this.pool.push(new Contact(this, this.pool.length));
    while (this.rows.length < count)
      this.rows.push(this.pool[this.rows.length]);
    this.rows.length = count;
    return this.rows;
  }
}
