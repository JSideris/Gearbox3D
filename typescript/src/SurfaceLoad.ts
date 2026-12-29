import type { World } from "./world.js";

// Layout mirrors cpp/include/load-reports.h. Do not copy the vectors here:
// a reused row must follow its stream across WASM heap growth.
const STRIDE = 25;
class SurfaceVector {
  constructor(
    private stream: SurfaceLoadStream,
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

/** Read-only view of one surface during one velocity substep. */
export class SurfaceLoad {
  readonly point: SurfaceVector;
  readonly liftForce: SurfaceVector;
  readonly dragForce: SurfaceVector;
  readonly localAirflow: SurfaceVector;
  readonly intrinsicMoment: SurfaceVector;
  /** @internal */
  constructor(
    private stream: SurfaceLoadStream,
    private offset: number,
  ) {
    this.point = new SurfaceVector(stream, offset + 10);
    this.liftForce = new SurfaceVector(stream, offset + 13);
    this.dragForce = new SurfaceVector(stream, offset + 16);
    this.localAirflow = new SurfaceVector(stream, offset + 19);
    this.intrinsicMoment = new SurfaceVector(stream, offset + 22);
  }
  get internalBodyId() {
    return this.stream.ints[this.offset];
  }
  get bodyId() {
    const id = this.internalBodyId;
    return this.stream.world.bodiesByInternalId[id]?.id ?? id;
  }
  get surfaceId() {
    return this.stream.ints[this.offset + 1];
  }
  get substep() {
    return this.stream.ints[this.offset + 2];
  }
  get step() {
    return this.stream.world.stepCount;
  }
  get limited() {
    return this.stream.ints[this.offset + 3] !== 0;
  }
  get timeOffset() {
    return this.stream.floats[this.offset + 4];
  }
  get duration() {
    return this.stream.floats[this.offset + 5];
  }
  get deflection() {
    return this.stream.floats[this.offset + 6];
  }
  get alpha() {
    return this.stream.floats[this.offset + 7];
  }
  get dynamicPressure() {
    return this.stream.floats[this.offset + 8];
  }
  /** Estimated signed moment about the specified hinge axis, in N·m. */
  get hingeMoment() {
    return this.stream.floats[this.offset + 9];
  }
}

/** @internal */
export class SurfaceLoadStream {
  private ids: Int32Array = new Int32Array(0);
  private values: Float32Array = new Float32Array(0);
  private pool: SurfaceLoad[] = [];
  private rows: SurfaceLoad[] = [];
  constructor(readonly world: World) {}
  private refresh() {
    const bytes = this.world.world.getSurfaceLoadView();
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
  read(): readonly SurfaceLoad[] {
    if (!this.world.getLoadReportingEnabled()) {
      this.rows.length = 0;
      return this.rows;
    }
    this.refresh();
    const n = this.ids.length / STRIDE;
    while (this.pool.length < n)
      this.pool.push(new SurfaceLoad(this, this.pool.length * STRIDE));
    while (this.rows.length < n) this.rows.push(this.pool[this.rows.length]);
    this.rows.length = n;
    return this.rows;
  }
}
