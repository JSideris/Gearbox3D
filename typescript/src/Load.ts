import type { World } from "./world.js";
import type { Vec3Like } from "./types.js";

/** Optional attribution for one application. IDs are independent of solver slots. */
export interface LoadSource {
  sourceId?: number;
  fixtureId?: number;
}

// Mirrors cpp/include/load-reports.h. All vectors have world-space components.
const STRIDE = 32;
const kinds = [
  "force",
  "torque",
  "impulse",
  "angularImpulse",
  "gravity",
  "field",
  "contact",
  "joint",
  "lift",
  "aeroDrag",
  "buoyancy",
  "waterDrag",
] as const;
export type LoadKind = (typeof kinds)[number];

class LoadVector {
  constructor(
    private stream: LoadStream,
    private offset: number,
  ) {}
  get x() {
    return this.stream.floats[this.offset];
  }
  get y() {
    return this.stream.floats[this.offset + 1];
  }
  get z() {
    return this.stream.floats[this.offset + 2];
  }
}

/** A live sample for one receiver. Copy values before stepping or mutating the world. */
export class Load {
  readonly point: Readonly<Vec3Like>;
  readonly linearImpulse: Readonly<Vec3Like>;
  /** Intrinsic angular impulse only. Add (point - origin) × linearImpulse once. */
  readonly angularImpulse: Readonly<Vec3Like>;
  readonly motorLinearImpulse: Readonly<Vec3Like>;
  readonly motorAngularImpulse: Readonly<Vec3Like>;
  readonly limitLinearImpulse: Readonly<Vec3Like>;
  readonly limitAngularImpulse: Readonly<Vec3Like>;

  /** @internal */
  constructor(
    private stream: LoadStream,
    private offset: number,
  ) {
    this.point = new LoadVector(stream, offset + 9);
    this.linearImpulse = new LoadVector(stream, offset + 12);
    this.angularImpulse = new LoadVector(stream, offset + 15);
    this.motorLinearImpulse = new LoadVector(stream, offset + 18);
    this.motorAngularImpulse = new LoadVector(stream, offset + 21);
    this.limitLinearImpulse = new LoadVector(stream, offset + 24);
    this.limitAngularImpulse = new LoadVector(stream, offset + 27);
  }
  get kind(): LoadKind {
    return kinds[this.stream.ints[this.offset]];
  }
  get internalBodyId() {
    return this.stream.ints[this.offset + 1];
  }
  get internalFixtureId() {
    return this.stream.ints[this.offset + 2];
  }
  get internalJointId() {
    return this.stream.ints[this.offset + 3];
  }
  get bodyId() {
    const id = this.internalBodyId;
    return this.stream.world.bodiesByInternalId[id]?.id ?? id;
  }
  get fixtureId() {
    const id = this.internalFixtureId;
    return id < 0
      ? undefined
      : (this.stream.world.fixturesByInternalId[id]?.id ?? id);
  }
  get jointId() {
    const id = this.internalJointId;
    return id < 0
      ? undefined
      : (this.stream.world.jointsByInternalId[id]?.id ??
          this.stream.world.detachedJointIds.get(id) ??
          id);
  }
  get sourceId() {
    const id = this.stream.ints[this.offset + 4];
    return id < 0 ? undefined : id;
  }
  get surfaceId() {
    const id = this.stream.ints[this.offset + 5];
    return id < 0 ? undefined : id;
  }
  /** Water displaced by this fixture (m³), sampled before integration. */
  get displacedVolume() {
    return this.kind === "buoyancy"
      ? this.stream.floats[this.offset + 30]
      : undefined;
  }
  /** Submerged fraction of this fixture's volume. */
  get submergedFraction() {
    return this.kind === "buoyancy"
      ? this.stream.floats[this.offset + 31]
      : undefined;
  }
  get step() {
    return this.stream.world.stepCount;
  }
  get substep() {
    return this.stream.ints[this.offset + 6];
  }
  get timeOffset() {
    return this.stream.floats[this.offset + 7];
  }
  get duration() {
    return this.stream.floats[this.offset + 8];
  }
}

/** @internal */
export class LoadStream {
  private ids: Int32Array = new Int32Array(0);
  private values: Float32Array = new Float32Array(0);
  private pool: Load[] = [];
  private rows: Load[] = [];
  constructor(readonly world: World) {}

  private refresh() {
    const bytes = this.world.world.getLoadView();
    this.ids = new Int32Array(
      bytes.buffer,
      bytes.byteOffset,
      bytes.byteLength / 4,
    );
    this.values = new Float32Array(
      bytes.buffer,
      bytes.byteOffset,
      bytes.byteLength / 4,
    );
  }

  get ints() {
    if (!this.ids.byteLength) this.refresh();
    return this.ids;
  }
  get floats() {
    if (!this.values.byteLength) this.refresh();
    return this.values;
  }

  read(): readonly Load[] {
    if (!this.world.getLoadReportingEnabled()) {
      this.rows.length = 0;
      return this.rows;
    }
    this.refresh();
    const count = this.ids.length / STRIDE;
    while (this.pool.length < count)
      this.pool.push(new Load(this, this.pool.length * STRIDE));
    while (this.rows.length < count)
      this.rows.push(this.pool[this.rows.length]);
    this.rows.length = count;
    return this.rows;
  }
}
