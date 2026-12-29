import {
  encode,
  decode,
  SnapshotBuffer,
  type WorldSnapshot,
} from "./Snapshot.js";
export { SnapshotBuffer, type WorldSnapshot } from "./Snapshot.js";
import type { FlatWater } from "./Buoyancy.js";
import {
  finite,
  uniformAirProperties,
  type UniformAir,
  type AirGridOptions,
} from "./Aerodynamics.js";
import {
  BODY_ID_OFFSET,
  FIXTURE_ID_OFFSET,
  MAX_BODIES,
  MAX_FIXTURES,
  QUERY_FLAGS,
  SHAPES,
} from "./constants.js";
import { BufferView } from "./BufferAccessor.js";
import { SurfaceLoadStream } from "./SurfaceLoad.js";
import { Load, LoadStream } from "./Load.js";
import { Contact, ContactStream } from "./Contact.js";
import { Body } from "./Body.js";
import { Fixture } from "./Fixture.js";
import { ForceField, type ForceFieldOptions } from "./ForceField.js";
import {
  type JointBreakEvent,
  HingeJoint,
  BallSocketJoint,
  FixedJoint,
  DistanceJoint,
  SpringJoint,
  SliderJoint,
  GearJoint,
} from "./joints.js";
import type {
  BodyOptions,
  DiagnosticAeroVector,
  DiagnosticBuoyancyEntry,
  DiagnosticBvhNode,
  DiagnosticContactPoint,
  DiagnosticInertiaAxes,
  DiagnosticIslandEntry,
  FixtureOptions,
  JointOptions,
  QueryOptions,
  RaycastHit,
  RaycastOptions,
  ShapeCastHit,
  ShapeCastQuery,
} from "./types.js";
import type { CppWorld } from "./wasm-types.js";
import { JS_OVERHEAD, estimateMapMemory } from "./MemoryEstimator.js";

export type Joint =
  | HingeJoint
  | BallSocketJoint
  | FixedJoint
  | DistanceJoint
  | SpringJoint
  | SliderJoint
  | GearJoint;

export type PooledShapeDescriptor =
  | {
      kind: "convexHull";
      vertices: Float32Array;
      indices: Uint32Array | null;
    }
  | {
      kind: "triangleMesh";
      vertices: Float32Array;
      indices: Uint32Array;
    }
  | {
      kind: "heightfield";
      rows: number;
      cols: number;
      cellSizeX: number;
      cellSizeZ: number;
      heights: Float32Array;
    };

export class World {
  world: CppWorld;
  private _liveBodyFloatData!: Float32Array;
  private _liveBodyIntData!: Int32Array;
  private _liveFixtureFloatData!: Float32Array;
  private _liveFixtureIntData!: Int32Array;

  private _bodyFloats!: BufferView<Float32Array>;
  private _bodyInts!: BufferView<Int32Array>;
  private _fixtureFloats!: BufferView<Float32Array>;
  private _fixtureInts!: BufferView<Int32Array>;

  private _heapBytes = 0;

  // Zero-copy spatial query views (salvaged from Gearbox2D PER-856 pattern)
  private _qHeader: Int32Array | null = null;
  private _qGeneration = -1;
  private _qHits: Int32Array = new Int32Array(0);
  private _rayHits: Float32Array = new Float32Array(0);
  private _batchOffsets: Int32Array = new Int32Array(0);
  private _batchInput: Float32Array = new Float32Array(0);
  private _batchExclude: Int32Array = new Int32Array(0);

  private surfaceLoadStream = new SurfaceLoadStream(this);
  private loadStream = new LoadStream(this);
  private loadReporting = false;
  private contactStream = new ContactStream(this);
  /** One callback per resolved point with positive normal impulse. Enable reporting first. */
  onContactImpulse?: (contact: Contact) => void;
  /** Fires once per armed joint, after any requested removals. */
  onJointBreak?: (event: JointBreakEvent) => void;
  private jointBreaks: readonly JointBreakEvent[] = [];
  /** @internal External IDs retained for load rows after deferred removal. */
  readonly detachedJointIds = new Map<number, number>();

  // Zero-copy opt-in diagnostic views
  private _diagHeader: Int32Array | null = null;
  private _diagGeneration = -1;
  private _diagContactInts: Int32Array = new Int32Array(0);
  private _diagContactFloats: Float32Array = new Float32Array(0);
  private _diagIslandInts: Int32Array = new Int32Array(0);
  private _diagBvhInts: Int32Array = new Int32Array(0);
  private _diagBvhFloats: Float32Array = new Float32Array(0);
  private _diagInertiaInts: Int32Array = new Int32Array(0);
  private _diagInertiaFloats: Float32Array = new Float32Array(0);
  private _diagAeroInts: Int32Array = new Int32Array(0);
  private _diagAeroFloats: Float32Array = new Float32Array(0);
  private _diagBuoyancyInts: Int32Array = new Int32Array(0);
  private _diagBuoyancyFloats: Float32Array = new Float32Array(0);

  private _shapeDescriptors = new Map<number, PooledShapeDescriptor>();

  waterPlane: FlatWater | null = null;

  bodiesById: { [key: number]: Body } = {};
  bodiesByInternalId: { [key: number]: Body } = {};
  fixturesById: { [key: number]: Fixture } = {};
  fixturesByInternalId: { [key: number]: Fixture } = {};
  jointsById: { [key: number]: Joint } = {};
  jointsByInternalId: { [key: number]: Joint } = {};

  nextInternalBodyId = 1;
  nextInternalFixtureId = 1;
  nextInternalJointId = 1;
  maxInternalIdThreshold = 0x7fffffff - 100000;

  interpolationAlpha = 1.0;
  stepCount = 0;
  invDt = 60.0;
  /** @internal Reaction samples retain the duration of their completed step. */
  lastStepInvDt = 60.0;

  /** @internal */
  _wasmMemoryGetter: (() => number) | null = null;

  onCollisionStart?: (
    idA: number | undefined,
    idB: number | undefined,
    fixtureIdA: number | undefined,
    fixtureIdB: number | undefined,
    impulse: number,
  ) => void;
  onCollisionEnd?: (
    idA: number | undefined,
    idB: number | undefined,
    fixtureIdA: number | undefined,
    fixtureIdB: number | undefined,
  ) => void;
  onSleep?: (id: number | undefined) => void;
  onWake?: (id: number | undefined) => void;

  constructor(world: CppWorld) {
    this.world = world;
    this.refreshViews();
  }

  get liveBodyFloatData(): Float32Array {
    this.ensureViews();
    return this._liveBodyFloatData;
  }
  get liveBodyIntData(): Int32Array {
    this.ensureViews();
    return this._liveBodyIntData;
  }
  get liveFixtureFloatData(): Float32Array {
    this.ensureViews();
    return this._liveFixtureFloatData;
  }
  get liveFixtureIntData(): Int32Array {
    this.ensureViews();
    return this._liveFixtureIntData;
  }

  get bodyFloats(): BufferView<Float32Array> {
    this.ensureViews();
    return this._bodyFloats;
  }
  get bodyInts(): BufferView<Int32Array> {
    this.ensureViews();
    return this._bodyInts;
  }
  get fixtureFloats(): BufferView<Float32Array> {
    this.ensureViews();
    return this._fixtureFloats;
  }
  get fixtureInts(): BufferView<Int32Array> {
    this.ensureViews();
    return this._fixtureInts;
  }

  private ensureViews() {
    if (!this._wasmMemoryGetter) return;
    const bytes = this._wasmMemoryGetter();
    const detached = this._liveBodyFloatData.byteLength === 0;
    if (bytes !== this._heapBytes || detached) this.refreshViews();
  }

  refreshViews() {
    this._liveBodyFloatData = this.world.getLiveBodyFloatData();
    this._liveBodyIntData = this.world.getLiveBodyIntData();
    this._liveFixtureFloatData = this.world.getLiveFixtureFloatData();
    this._liveFixtureIntData = this.world.getLiveFixtureIntData();

    this._bodyFloats = new BufferView(this._liveBodyFloatData, MAX_BODIES);
    this._bodyInts = new BufferView(this._liveBodyIntData, MAX_BODIES);
    this._fixtureFloats = new BufferView(
      this._liveFixtureFloatData,
      MAX_FIXTURES,
    );
    this._fixtureInts = new BufferView(this._liveFixtureIntData, MAX_FIXTURES);

    this._heapBytes = this._wasmMemoryGetter?.() ?? 0;
    this._diagHeader = null;
    this._diagGeneration = -1;
  }

  /** Capture between steps. Snapshots are specific to this engine build. */
  takeSnapshot(): Uint8Array {
    return this.writeSnapshot(this.createSnapshotBuffer());
  }

  createSnapshotBuffer(): SnapshotBuffer {
    return new SnapshotBuffer();
  }

  /** The returned view is valid until the buffer is written again. */
  writeSnapshot(buffer: SnapshotBuffer): Uint8Array {
    return encode(this, this._shapeDescriptors, buffer);
  }

  /** Reacquire body, joint and fixture wrappers after successful restoration. */
  restoreSnapshot(snapshot: WorldSnapshot): void {
    this._shapeDescriptors = decode(this, snapshot);
    this.jointBreaks = [];
    this.detachedJointIds.clear();
    this._qHeader = null;
    this._qGeneration = -1;
    this.contactStream = new ContactStream(this);
    this.surfaceLoadStream = new SurfaceLoadStream(this);
    this.loadStream = new LoadStream(this);
    this.loadReporting = this.world.getLoadReportingEnabled();
    this.refreshViews();
  }

  clear() {
    this.world.clear();
    this._shapeDescriptors.clear();
    this.jointBreaks = [];
    this.detachedJointIds.clear();
    this.waterPlane = null;
    this.bodiesById = {};
    this.bodiesByInternalId = {};
    this.fixturesById = {};
    this.fixturesByInternalId = {};
    this.jointsById = {};
    this.jointsByInternalId = {};
    this.nextInternalBodyId = 1;
    this.nextInternalFixtureId = 1;
    this.nextInternalJointId = 1;
    this.refreshViews();
  }

  destroy() {
    if (this.world) {
      this.world.delete();
      (this as any).world = null;
    }
    this._shapeDescriptors.clear();
    this.jointBreaks = [];
    this.detachedJointIds.clear();
    this.waterPlane = null;
    this.bodiesById = {};
    this.bodiesByInternalId = {};
    this.fixturesById = {};
    this.fixturesByInternalId = {};
    this.jointsById = {};
    this.jointsByInternalId = {};
  }

  setDefragThreshold(threshold: number) {
    this.maxInternalIdThreshold = threshold;
  }

  /** @internal */
  getNextInternalBodyId(): number {
    if (this.nextInternalBodyId >= this.maxInternalIdThreshold)
      this.defragmentInternalIds();
    return this.nextInternalBodyId++;
  }

  /** @internal */
  getNextInternalFixtureId(): number {
    if (this.nextInternalFixtureId >= this.maxInternalIdThreshold)
      this.defragmentInternalIds();
    return this.nextInternalFixtureId++;
  }

  /** @internal */
  getNextInternalJointId(): number {
    if (this.nextInternalJointId >= this.maxInternalIdThreshold)
      this.defragmentInternalIds();
    return this.nextInternalJointId++;
  }

  defragmentInternalIds() {
    const oldBodies = Object.values(this.bodiesByInternalId);
    const oldFixtures = Object.values(this.fixturesByInternalId);
    const oldJoints = Object.values(this.jointsByInternalId);

    this.bodiesByInternalId = {};
    this.fixturesByInternalId = {};
    this.jointsByInternalId = {};

    let nextBodyId = 1;
    for (const body of oldBodies) {
      const oldId = body.internalId;
      const newId = nextBodyId++;
      this.world.updateBodyId(oldId, newId);
      body.internalId = newId;
      this.bodiesByInternalId[newId] = body;
    }

    let nextFixtureId = 1;
    for (const fixture of oldFixtures) {
      const oldId = fixture.internalId;
      const newId = nextFixtureId++;
      this.world.updateFixtureId(oldId, newId);
      fixture.internalId = newId;
      this.fixturesByInternalId[newId] = fixture;
    }

    let nextJointId = 1;
    for (const joint of oldJoints) {
      const oldId = joint.internalId;
      const newId = nextJointId++;
      this.world.updateJointId(oldId, newId);
      joint.internalId = newId;
      this.jointsByInternalId[newId] = joint;
    }

    this.world.syncDefragmentedIds();

    this.nextInternalBodyId = nextBodyId;
    this.nextInternalFixtureId = nextFixtureId;
    this.nextInternalJointId = nextJointId;
  }

  // --- Fluid Dynamics & Force Fields ---
  setWater({
    surfacePoint,
    normal = { x: 0, y: 1, z: 0 },
    density = 1000,
    drag = false,
    velocity = { x: 0, y: 0, z: 0 },
  }: FlatWater) {
    if (
      !this.world.setWater(
        surfacePoint.x,
        surfacePoint.y,
        surfacePoint.z,
        normal.x,
        normal.y,
        normal.z,
        density,
        drag,
        velocity.x,
        velocity.y,
        velocity.z,
      )
    ) {
      throw new RangeError(
        "Water requires finite surface point/normal/velocity and nonnegative finite density",
      );
    }
    this.waterPlane = {
      surfacePoint: { x: surfacePoint.x, y: surfacePoint.y, z: surfacePoint.z },
      normal: { x: normal.x, y: normal.y, z: normal.z },
      density,
      drag,
      velocity: { x: velocity.x, y: velocity.y, z: velocity.z },
    };
  }

  clearWater() {
    this.world.clearWater();
    this.waterPlane = null;
  }

  setAir(air: UniformAir) {
    const { velocity = { x: 0, y: 0, z: 0 } } = air;
    const { density, speedOfSound } = uniformAirProperties(air);
    this.world.setAir(
      finite(velocity.x),
      finite(velocity.y),
      finite(velocity.z),
      density,
      speedOfSound,
    );
  }

  setAirGrid(grid: AirGridOptions): boolean {
    const origin = grid.origin ?? { x: 0, y: 0, z: 0 };
    const spacing = finite(grid.spacing ?? 1.0);
    const speedOfSound = finite(grid.speedOfSound ?? 343);
    return this.world.setAirGrid(
      grid.nx,
      grid.ny,
      grid.nz,
      finite(origin.x),
      finite(origin.y),
      finite(origin.z),
      spacing,
      grid.samples,
      speedOfSound,
    );
  }

  // --- Pooled 3D Shapes ---
  createConvexHullShape(
    vertices: number[] | Float32Array,
    indices?: number[] | Int32Array,
  ): number {
    const handle = this.world.createConvexHullShape(vertices, indices ?? null);
    if (handle >= 0) {
      this._shapeDescriptors.set(handle, {
        kind: "convexHull",
        vertices: new Float32Array(vertices),
        indices:
          indices && indices.length > 0 ? new Uint32Array(indices) : null,
      });
    }
    return handle;
  }

  createTriangleMeshShape(
    vertices: number[] | Float32Array,
    indices: number[] | Int32Array,
  ): number {
    const handle = this.world.createTriangleMeshShape(vertices, indices);
    if (handle >= 0) {
      this._shapeDescriptors.set(handle, {
        kind: "triangleMesh",
        vertices: new Float32Array(vertices),
        indices: new Uint32Array(indices),
      });
    }
    return handle;
  }

  createHeightfieldShape(
    rows: number,
    cols: number,
    cellSizeX: number,
    cellSizeZ: number,
    heights: number[] | Float32Array,
  ): number {
    const handle = this.world.createHeightfieldShape(
      rows,
      cols,
      cellSizeX,
      cellSizeZ,
      heights,
    );
    if (handle >= 0) {
      this._shapeDescriptors.set(handle, {
        kind: "heightfield",
        rows,
        cols,
        cellSizeX,
        cellSizeZ,
        heights: new Float32Array(heights),
      });
    }
    return handle;
  }

  getShapeDescriptor(handle: number): PooledShapeDescriptor | undefined {
    return this._shapeDescriptors.get(handle);
  }

  releaseShape(handle: number): void {
    this.world.releaseShape(handle);
    this._shapeDescriptors.delete(handle);
  }

  createForceField(options: ForceFieldOptions): ForceField {
    return new ForceField(this, options);
  }

  // --- Bodies & Fixtures ---
  createBody(options: BodyOptions = {}): Body {
    const internalId = this.getNextInternalBodyId();
    const externalId = options.id;
    const body = Body.create(this, internalId, externalId, options);
    this.bodiesByInternalId[internalId] = body;
    if (externalId !== undefined) this.bodiesById[externalId] = body;
    return body;
  }

  /** Toggle an assembly between steps. Validate every wrapper before changing the first. */
  setBodiesEnabled(bodies: readonly Body[], enabled: boolean): void {
    for (const body of bodies) {
      if (this.bodiesByInternalId[body.internalId] !== body) {
        throw new Error("Body does not belong to this world");
      }
    }
    for (const body of bodies) body.setEnabled(enabled);
  }

  createFixture(bodyId: number, options: FixtureOptions): Fixture {
    const body = this.bodiesById[bodyId];
    if (!body) throw new Error(`Body with id ${bodyId} not found`);
    return Fixture.create(body, options);
  }

  removeBody(body: Body) {
    for (const fixture of body.fixtures) {
      if (fixture.id !== undefined) delete this.fixturesById[fixture.id];
      delete this.fixturesByInternalId[fixture.internalId];
    }
    for (const joint of [...body.joints]) {
      this.removeJointInternal(joint);
    }
    this.world.removeObject(body.internalId);
    delete this.bodiesByInternalId[body.internalId];
    if (body.id !== undefined) delete this.bodiesById[body.id];
    this.refreshViews();
    this.syncIndices();
  }

  removeObject(id: number) {
    const body = this.bodiesById[id];
    if (body) this.removeBody(body);
  }

  private removeJointInternal(joint: Joint) {
    if (this.loadReporting && joint.id !== undefined)
      this.detachedJointIds.set(joint.internalId, joint.id);
    delete this.jointsByInternalId[joint.internalId];
    if (joint._externalId !== undefined)
      delete this.jointsById[joint._externalId];
    for (const b of joint.getConnectedBodies()) {
      const idx = b.joints.indexOf(joint);
      if (idx !== -1) b.joints.splice(idx, 1);
    }
    // Clean up any GearJoints referencing this joint (mirroring C++ World::removeJoint)
    for (const candidate of Object.values(this.jointsByInternalId)) {
      if (
        candidate instanceof GearJoint &&
        (candidate.joint1 === joint || candidate.joint2 === joint)
      ) {
        this.removeJointInternal(candidate);
      }
    }
  }

  syncIndices() {
    const bodyCount = this.world.getBodyCount();
    for (let i = 0; i < bodyCount; i++) {
      const internalId = this.bodyInts.get(i, BODY_ID_OFFSET);
      const body = this.bodiesByInternalId[internalId];
      if (body) body.index = i;
    }
    const fixtureCount = this.world.getFixtureCount();
    for (let i = 0; i < fixtureCount; i++) {
      const internalId = this.fixtureInts.get(i, FIXTURE_ID_OFFSET);
      const fixture = this.fixturesByInternalId[internalId];
      if (fixture) fixture.index = i;
    }
  }

  getBodyById(id: number): Body | undefined {
    return this.bodiesById[id];
  }
  getBodyCount(): number {
    return this.world.getBodyCount();
  }
  getFixtureCount(): number {
    return this.world.getFixtureCount();
  }

  iterateBodies(callback: (body: Body) => void) {
    const count = this.world.getBodyCount();
    for (let i = 0; i < count; i++) {
      const internalId = this.bodyInts.get(i, BODY_ID_OFFSET);
      const body = this.bodiesByInternalId[internalId];
      if (body) callback(body);
    }
  }

  // --- Joints ---
  private resolveAnchors(bodyA: Body, bodyB: Body, options: JointOptions) {
    if (options.worldAnchor) {
      return {
        anchorA: bodyA.worldToLocal(options.worldAnchor),
        anchorB: bodyB.worldToLocal(options.worldAnchor),
      };
    }
    return {
      anchorA: options.anchorA ?? { x: 0, y: 0, z: 0 },
      anchorB: options.anchorB ?? { x: 0, y: 0, z: 0 },
    };
  }

  createHingeJoint(
    bodyA: Body,
    bodyB: Body,
    options: JointOptions = {},
  ): HingeJoint {
    const internalId = this.getNextInternalJointId();
    const { anchorA, anchorB } = this.resolveAnchors(bodyA, bodyB, options);
    const axisA =
      options.axisA ??
      (options.worldAxis
        ? bodyA.worldDirectionToLocal(options.worldAxis)
        : { x: 0, y: 1, z: 0 });
    const axisB =
      options.axisB ??
      (options.worldAxis
        ? bodyB.worldDirectionToLocal(options.worldAxis)
        : { x: 0, y: 1, z: 0 });
    this.world.createHingeJoint(
      internalId,
      bodyA.internalId,
      bodyB.internalId,
      anchorA.x,
      anchorA.y,
      anchorA.z,
      anchorB.x,
      anchorB.y,
      anchorB.z,
      axisA.x,
      axisA.y,
      axisA.z,
      axisB.x,
      axisB.y,
      axisB.z,
    );
    const joint = new HingeJoint(
      internalId,
      this,
      bodyA,
      bodyB,
      anchorA,
      anchorB,
      axisA,
      axisB,
      options.id,
    );
    if (
      options.enableLimit ||
      options.lowerAngle !== undefined ||
      options.upperAngle !== undefined
    ) {
      joint.setLimits(
        options.lowerAngle ?? 0,
        options.upperAngle ?? 0,
        options.enableLimit ?? true,
      );
    }
    if (
      options.enableMotor ||
      options.motorSpeed !== undefined ||
      options.maxMotorTorque !== undefined
    ) {
      joint.setMotor(
        options.motorSpeed ?? 0,
        options.maxMotorTorque ?? 0,
        options.enableMotor ?? true,
      );
    }
    this.jointsByInternalId[internalId] = joint;
    if (options.id !== undefined) this.jointsById[options.id] = joint;
    return joint;
  }

  createFixedJoint(
    bodyA: Body,
    bodyB: Body,
    options: JointOptions = {},
  ): FixedJoint {
    if (
      bodyA === bodyB ||
      this.bodiesByInternalId[bodyA.internalId] !== bodyA ||
      this.bodiesByInternalId[bodyB.internalId] !== bodyB
    ) {
      throw new TypeError(
        "A fixed joint needs two distinct live bodies in this world",
      );
    }
    if (options.id !== undefined && this.jointsById[options.id])
      throw new Error("Duplicate joint id");
    // A single anchor selects the common mount point. With no options,
    // weld at B's center so creation preserves the current separation.
    const { anchorA, anchorB } = this.resolveAnchors(
      bodyA,
      bodyB,
      options.worldAnchor || (options.anchorA && options.anchorB)
        ? options
        : {
            worldAnchor: options.anchorA
              ? bodyA.localToWorld(options.anchorA)
              : bodyB.localToWorld(options.anchorB ?? { x: 0, y: 0, z: 0 }),
          },
    );
    if (
      ![anchorA.x, anchorA.y, anchorA.z, anchorB.x, anchorB.y, anchorB.z].every(
        Number.isFinite,
      )
    )
      throw new RangeError("Fixed joint anchors must be finite");
    const internalId = this.getNextInternalJointId();
    this.world.createFixedJoint(
      internalId,
      bodyA.internalId,
      bodyB.internalId,
      anchorA.x,
      anchorA.y,
      anchorA.z,
      anchorB.x,
      anchorB.y,
      anchorB.z,
    );
    if (bodyA.isEnabled()) bodyA.wakeUp();
    if (bodyB.isEnabled()) bodyB.wakeUp();
    const joint = new FixedJoint(
      internalId,
      this,
      bodyA,
      bodyB,
      anchorA,
      anchorB,
      options.id,
    );
    this.jointsByInternalId[internalId] = joint;
    if (options.id !== undefined) this.jointsById[options.id] = joint;
    return joint;
  }

  createBallSocketJoint(
    bodyA: Body,
    bodyB: Body,
    options: JointOptions = {},
  ): BallSocketJoint {
    const internalId = this.getNextInternalJointId();
    const { anchorA, anchorB } = this.resolveAnchors(bodyA, bodyB, options);
    this.world.createBallSocketJoint(
      internalId,
      bodyA.internalId,
      bodyB.internalId,
      anchorA.x,
      anchorA.y,
      anchorA.z,
      anchorB.x,
      anchorB.y,
      anchorB.z,
    );
    const joint = new BallSocketJoint(
      internalId,
      this,
      bodyA,
      bodyB,
      anchorA,
      anchorB,
      options.id,
    );
    this.jointsByInternalId[internalId] = joint;
    if (options.id !== undefined) this.jointsById[options.id] = joint;
    return joint;
  }

  createDistanceJoint(
    bodyA: Body,
    bodyB: Body,
    options: JointOptions = {},
  ): DistanceJoint {
    const internalId = this.getNextInternalJointId();
    const { anchorA, anchorB } = this.resolveAnchors(bodyA, bodyB, options);
    let length = options.length;
    if (length === undefined) {
      const wa = bodyA.localToWorld(anchorA);
      const wb = bodyB.localToWorld(anchorB);
      length = Math.hypot(wb.x - wa.x, wb.y - wa.y, wb.z - wa.z);
    }
    this.world.createDistanceJoint(
      internalId,
      bodyA.internalId,
      bodyB.internalId,
      anchorA.x,
      anchorA.y,
      anchorA.z,
      anchorB.x,
      anchorB.y,
      anchorB.z,
      length,
    );
    const joint = new DistanceJoint(
      internalId,
      this,
      bodyA,
      bodyB,
      anchorA,
      anchorB,
      length,
      options.id,
    );
    this.jointsByInternalId[internalId] = joint;
    if (options.id !== undefined) this.jointsById[options.id] = joint;
    return joint;
  }

  createSpringJoint(
    bodyA: Body,
    bodyB: Body,
    options: JointOptions = {},
  ): SpringJoint {
    const internalId = this.getNextInternalJointId();
    const { anchorA, anchorB } = this.resolveAnchors(bodyA, bodyB, options);
    const frequencyHz = options.frequencyHz ?? 5.0;
    const dampingRatio = options.dampingRatio ?? 0.7;
    let length = options.length;
    if (length === undefined) {
      const wa = bodyA.localToWorld(anchorA);
      const wb = bodyB.localToWorld(anchorB);
      length = Math.hypot(wb.x - wa.x, wb.y - wa.y, wb.z - wa.z);
    }
    this.world.createSpringJoint(
      internalId,
      bodyA.internalId,
      bodyB.internalId,
      anchorA.x,
      anchorA.y,
      anchorA.z,
      anchorB.x,
      anchorB.y,
      anchorB.z,
      length,
      frequencyHz,
      dampingRatio,
    );
    const joint = new SpringJoint(
      internalId,
      this,
      bodyA,
      bodyB,
      anchorA,
      anchorB,
      length,
      frequencyHz,
      dampingRatio,
      options.id,
    );
    this.jointsByInternalId[internalId] = joint;
    if (options.id !== undefined) this.jointsById[options.id] = joint;
    return joint;
  }

  createSliderJoint(
    bodyA: Body,
    bodyB: Body,
    options: JointOptions = {},
  ): SliderJoint {
    const internalId = this.getNextInternalJointId();
    const { anchorA, anchorB } = this.resolveAnchors(bodyA, bodyB, options);
    const axisA =
      options.axisA ??
      (options.worldAxis
        ? bodyA.worldDirectionToLocal(options.worldAxis)
        : { x: 1, y: 0, z: 0 });
    this.world.createSliderJoint(
      internalId,
      bodyA.internalId,
      bodyB.internalId,
      anchorA.x,
      anchorA.y,
      anchorA.z,
      anchorB.x,
      anchorB.y,
      anchorB.z,
      axisA.x,
      axisA.y,
      axisA.z,
    );
    const joint = new SliderJoint(
      internalId,
      this,
      bodyA,
      bodyB,
      anchorA,
      anchorB,
      axisA,
      options.id,
    );
    if (
      options.enableLimit ||
      options.lowerTranslation !== undefined ||
      options.upperTranslation !== undefined
    ) {
      joint.setLimits(
        options.lowerTranslation ?? 0,
        options.upperTranslation ?? 0,
        options.enableLimit ?? true,
      );
    }
    if (
      options.enableMotor ||
      options.motorSpeed !== undefined ||
      options.maxMotorForce !== undefined
    ) {
      joint.setMotor(
        options.motorSpeed ?? 0,
        options.maxMotorForce ?? 0,
        options.enableMotor ?? true,
      );
    }
    this.jointsByInternalId[internalId] = joint;
    if (options.id !== undefined) this.jointsById[options.id] = joint;
    return joint;
  }

  createGearJoint(
    joint1: HingeJoint | SliderJoint,
    joint2: HingeJoint | SliderJoint,
    options: JointOptions = {},
  ): GearJoint {
    const internalId = this.getNextInternalJointId();
    const ratio = options.ratio ?? 1.0;
    this.world.createGearJoint(
      internalId,
      joint1.internalId,
      joint2.internalId,
      ratio,
    );
    const joint = new GearJoint(
      internalId,
      this,
      joint1,
      joint2,
      ratio,
      options.id,
    );
    this.jointsByInternalId[internalId] = joint;
    if (options.id !== undefined) this.jointsById[options.id] = joint;
    return joint;
  }

  removeJoint(id: number) {
    const joint = this.jointsById[id] || this.jointsByInternalId[id];
    if (joint) {
      this.world.removeJoint(joint.internalId);
      this.removeJointInternal(joint);
    }
  }

  getJointById(id: number): Joint | undefined {
    return this.jointsById[id];
  }

  // --- World Configuration ---
  setTimeStep(dt: number) {
    this.world.setTimeStep(dt);
    this.invDt = dt > 0 ? 1.0 / dt : 0;
  }
  setGravity(x: number, y: number, z: number) {
    this.world.setGravity(x, y, z);
  }
  setVelocityIterations(iters: number) {
    this.world.setVelocityIterations(iters);
  }
  setPositionIterations(iters: number) {
    this.world.setPositionIterations(iters);
  }
  /** Additional impact solves per velocity substep. Defaults to 4, clamped to 0–64. */
  setMaxCCDSubSteps(steps: number) {
    this.world.setMaxCCDSubSteps(steps);
  }

  getMaxCCDSubSteps(): number {
    return this.world.getMaxCCDSubSteps();
  }

  setVelocitySubSteps(steps: number) {
    this.world.setVelocitySubSteps(steps);
  }
  setHasPenetrationResolution(v: boolean) {
    this.world.setHasPenetrationResolution(v);
  }
  setHasRestitution(v: boolean) {
    this.world.setHasRestitution(v);
  }
  setHasFriction(v: boolean) {
    this.world.setHasFriction(v);
  }
  setHasKrb(v: boolean) {
    this.world.setHasKrb(v);
  }
  setSpeculativeMargin(v: number) {
    this.world.setSpeculativeMargin(v);
  }
  getSpeculativeMargin(): number {
    return this.world.getSpeculativeMargin();
  }

  // --- Zero-Copy Spatial Queries ---
  get queryHits(): Int32Array {
    return this._qHits;
  }
  get rayHits(): Float32Array {
    return this._rayHits;
  }
  get batchOffsets(): Int32Array {
    return this._batchOffsets;
  }

  private static queryFlags(
    opts: { skipSensors?: boolean; uniqueBodies?: boolean } | undefined,
    uniqueDefault: boolean,
  ) {
    let flags = 0;
    if (opts?.uniqueBodies ?? uniqueDefault) flags |= QUERY_FLAGS.UNIQUE_BODIES;
    if (opts?.skipSensors) flags |= QUERY_FLAGS.SKIP_SENSORS;
    return flags;
  }

  private syncQueryViews(forceRefresh = false) {
    if (
      forceRefresh ||
      !this._qHeader ||
      this._qHeader.byteLength === 0 ||
      this._qHeader.length === 0
    ) {
      this._qHeader = this.world.getQueryHeader();
      this._qGeneration = -1;
    }
    const gen = this._qHeader[0];
    if (forceRefresh || gen !== this._qGeneration) {
      this._qHits = this.world.getQueryHitsView();
      this._rayHits = this.world.getRayHitsView();
      this._batchOffsets = this.world.getBatchOffsetsView();
      this._batchInput = this.world.getBatchInputView();
      this._batchExclude = this.world.getBatchExcludeView();
      this._qGeneration = gen;
    }
  }

  queryAABB(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
    opts?: QueryOptions,
  ): Body[] {
    const n = this.world.queryAABB(
      minX,
      minY,
      minZ,
      maxX,
      maxY,
      maxZ,
      (opts?.mask ?? 0xffffffff) >>> 0,
      World.queryFlags(opts, true),
    );
    this.syncQueryViews();
    if (this._qHits.length < n * 2) this.syncQueryViews(true);
    const out: Body[] = [];
    for (let i = 0; i < n; i++) {
      const body = this.bodiesByInternalId[this._qHits[i * 2 + 1]];
      if (body) out.push(body);
    }
    return out;
  }

  queryRadius(
    x: number,
    y: number,
    z: number,
    radius: number,
    opts?: QueryOptions,
  ): Body[] {
    const n = this.world.queryRadius(
      x,
      y,
      z,
      radius,
      (opts?.mask ?? 0xffffffff) >>> 0,
      World.queryFlags(opts, true),
    );
    this.syncQueryViews();
    if (this._qHits.length < n * 2) this.syncQueryViews(true);
    const out: Body[] = [];
    for (let i = 0; i < n; i++) {
      const body = this.bodiesByInternalId[this._qHits[i * 2 + 1]];
      if (body) out.push(body);
    }
    return out;
  }

  queryRadiusBatch(
    queries: Array<{
      x: number;
      y: number;
      z: number;
      radius: number;
      exclude?: { internalId: number } | null;
    }>,
    opts?: QueryOptions,
  ): Body[][] {
    const count = queries.length;
    if (count === 0) return [];
    this.world.reserveQueryBatch(count);
    this.syncQueryViews();
    if (
      this._batchInput.length < count * 4 ||
      this._batchExclude.length < count ||
      this._batchOffsets.length < count + 1
    ) {
      this.syncQueryViews(true);
    }
    for (let i = 0; i < count; i++) {
      const q = queries[i];
      this._batchInput[i * 4 + 0] = q.x;
      this._batchInput[i * 4 + 1] = q.y;
      this._batchInput[i * 4 + 2] = q.z;
      this._batchInput[i * 4 + 3] = q.radius;
      this._batchExclude[i] = q.exclude?.internalId ?? -1;
    }
    const totalHits = this.world.queryRadiusBatch(
      count,
      (opts?.mask ?? 0xffffffff) >>> 0,
      World.queryFlags(opts, true),
    );
    this.syncQueryViews();
    if (
      this._batchOffsets.length < count + 1 ||
      this._qHits.length < totalHits * 2
    ) {
      this.syncQueryViews(true);
    }
    const out: Body[][] = new Array(count);
    for (let i = 0; i < count; i++) {
      const start = this._batchOffsets[i];
      const end = this._batchOffsets[i + 1];
      const bodies: Body[] = [];
      for (let k = start; k < end; k++) {
        const body = this.bodiesByInternalId[this._qHits[k * 2 + 1]];
        if (body) bodies.push(body);
      }
      out[i] = bodies;
    }
    return out;
  }

  /** Earliest hit, including initial overlap at fraction zero. */
  shapeCast(
    query: ShapeCastQuery & QueryOptions,
  ): ShapeCastHit<Body, Fixture> | null {
    return this.shapeCastBatch([query], query)[0];
  }

  shapeCastBatch(
    queries: readonly ShapeCastQuery[],
    opts?: QueryOptions,
  ): (ShapeCastHit<Body, Fixture> | null)[] {
    this.shapeCastBatchRaw(queries, opts);
    return queries.map((_, i) => {
      const index = this._batchOffsets[i];
      if (index === this._batchOffsets[i + 1]) return null;
      const fixture = this.fixturesByInternalId[this._qHits[2 * index]];
      const body = this.bodiesByInternalId[this._qHits[2 * index + 1]];
      if (!fixture || !body) return null;
      const k = index * 7;
      const r = this._rayHits;
      return {
        body,
        fixture,
        bodyId: body.id ?? body.internalId,
        fixtureId: fixture.id ?? fixture.internalId,
        fraction: r[k],
        point: { x: r[k + 1], y: r[k + 2], z: r[k + 3] },
        normal: { x: r[k + 4], y: r[k + 5], z: r[k + 6] },
      };
    });
  }

  /**
   * Writes closest hits to queryHits (internal fixture/body pairs), rayHits
   * (fraction, point xyz, normal xyz), and batchOffsets. Consume these WASM
   * views before the next query or heap growth. Returns the total hit count.
   */
  shapeCastBatchRaw(
    queries: readonly ShapeCastQuery[],
    opts?: QueryOptions,
  ): number {
    this.world.reserveShapeCastBatch(queries.length);
    this.syncQueryViews();
    const r = this._batchInput;
    for (let i = 0; i < queries.length; ++i) {
      const q = queries[i];
      if (
        !Number.isInteger(q.shape) ||
        q.shape < SHAPES.POINT ||
        q.shape > SHAPES.CONVEX_HULL ||
        q.shape === SHAPES.PLANE
      ) {
        throw new RangeError("Shape casts require a convex shape");
      }
      if (q.shape === SHAPES.CONVEX_HULL && !Number.isInteger(q.shapeHandle)) {
        throw new RangeError("Convex hull casts require a shapeHandle");
      }
      const k = i * 20;
      r[k] = q.shape;
      r[k + 1] =
        q.shape === SHAPES.CONVEX_HULL ? q.shapeHandle! : (q.radius ?? 0.5);
      r[k + 2] = q.halfHeight ?? (q.height ?? 1) / 2;
      r[k + 3] = q.hx ?? (q.width ?? 1) / 2;
      r[k + 4] = q.hy ?? (q.height ?? 1) / 2;
      r[k + 5] = q.hz ?? (q.depth ?? 1) / 2;
      r[k + 6] = q.position.x;
      r[k + 7] = q.position.y;
      r[k + 8] = q.position.z;
      r[k + 9] = q.rotation?.x ?? 0;
      r[k + 10] = q.rotation?.y ?? 0;
      r[k + 11] = q.rotation?.z ?? 0;
      r[k + 12] = q.rotation?.w ?? 1;
      r[k + 13] = q.translation.x;
      r[k + 14] = q.translation.y;
      r[k + 15] = q.translation.z;
      r[k + 16] = q.angularDelta?.x ?? 0;
      r[k + 17] = q.angularDelta?.y ?? 0;
      r[k + 18] = q.angularDelta?.z ?? 0;
      r[k + 19] = q.maxFraction ?? 1;
      this._batchExclude[i] = q.exclude?.internalId ?? -1;
    }
    const count = this.world.shapeCastBatch(
      queries.length,
      (opts?.mask ?? 0xffffffff) >>> 0,
      World.queryFlags(opts, false),
    );
    this.syncQueryViews();
    return count;
  }

  raycast(
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
    opts?: RaycastOptions,
  ): RaycastHit<Body, Fixture> | null {
    const n = this.world.raycast(
      x1,
      y1,
      z1,
      x2,
      y2,
      z2,
      (opts?.mask ?? 0xffffffff) >>> 0,
      World.queryFlags(opts, false),
      opts?.exclude?.internalId ?? -1,
    );
    this.syncQueryViews();
    if (n <= 0) return null;
    if (this._qHits.length < 2 || this._rayHits.length < 7) {
      this.syncQueryViews(true);
    }
    const fixture = this.fixturesByInternalId[this._qHits[0]];
    const body = this.bodiesByInternalId[this._qHits[1]];
    if (!body || !fixture) return null;
    const r = this._rayHits;
    return {
      body,
      fixture,
      fraction: r[0],
      x: r[1],
      y: r[2],
      z: r[3],
      nx: r[4],
      ny: r[5],
      nz: r[6],
    };
  }

  /** Reusable applied aerodynamic samples for the most recent step. */
  getSurfaceLoads() {
    return this.surfaceLoadStream.read();
  }

  /** Enable before applying loads. Samples are replaced on each step. */
  setLoadReportingEnabled(enabled: boolean) {
    this.world.setLoadReportingEnabled(enabled);
    this.loadReporting = enabled;
  }

  getLoadReportingEnabled() {
    return this.loadReporting;
  }

  /** Reusable per-receiver samples for the most recent step. */
  getLoads(): readonly Load[] {
    return this.loadStream.read();
  }

  setContactReportingEnabled(enabled: boolean) {
    this.world.setContactReportingEnabled(enabled);
  }

  getContactReportingEnabled(): boolean {
    return this.world.getContactReportingEnabled();
  }

  /** Reusable view of all point samples from the last step, including sensors. */
  getContacts(): readonly Contact[] {
    return this.contactStream.read();
  }

  // --- Opt-In Read-Only Engine Diagnostics ---
  setDiagnosticsEnabled(enabled: boolean): void {
    this.world.setDiagnosticsEnabled?.(enabled);
  }

  getDiagnosticsEnabled(): boolean {
    return this.world.getDiagnosticsEnabled?.() ?? false;
  }

  private resolveBodyExternalId(internalId: number): number {
    const body = this.bodiesByInternalId[internalId];
    return body ? (body.id ?? body.internalId) : internalId;
  }

  private resolveFixtureExternalId(internalId: number): number {
    const fixture = this.fixturesByInternalId[internalId];
    return fixture ? (fixture.id ?? fixture.internalId) : internalId;
  }

  private syncDiagViews(forceRefresh = false): boolean {
    if (!this.world.getDiagHeader) return false;
    if (
      forceRefresh ||
      !this._diagHeader ||
      this._diagHeader.byteLength === 0 ||
      this._diagHeader.length === 0
    ) {
      this._diagHeader = this.world.getDiagHeader();
      this._diagGeneration = -1;
    }
    const gen = this._diagHeader[0];
    if (forceRefresh || gen !== this._diagGeneration) {
      this._diagContactInts =
        this.world.getDiagContactIntsView?.() ?? new Int32Array(0);
      this._diagContactFloats =
        this.world.getDiagContactFloatsView?.() ?? new Float32Array(0);
      this._diagIslandInts =
        this.world.getDiagIslandIntsView?.() ?? new Int32Array(0);
      this._diagBvhInts =
        this.world.getDiagBvhIntsView?.() ?? new Int32Array(0);
      this._diagBvhFloats =
        this.world.getDiagBvhFloatsView?.() ?? new Float32Array(0);
      this._diagInertiaInts =
        this.world.getDiagInertiaIntsView?.() ?? new Int32Array(0);
      this._diagInertiaFloats =
        this.world.getDiagInertiaFloatsView?.() ?? new Float32Array(0);
      this._diagAeroInts =
        this.world.getDiagAeroIntsView?.() ?? new Int32Array(0);
      this._diagAeroFloats =
        this.world.getDiagAeroFloatsView?.() ?? new Float32Array(0);
      this._diagBuoyancyInts =
        this.world.getDiagBuoyancyIntsView?.() ?? new Int32Array(0);
      this._diagBuoyancyFloats =
        this.world.getDiagBuoyancyFloatsView?.() ?? new Float32Array(0);
      this._diagGeneration = gen;
    }
    return true;
  }

  getDiagnosticContacts(): DiagnosticContactPoint[] {
    if (
      !this.getDiagnosticsEnabled() ||
      !this.world.collectContactDiagnostics
    ) {
      return [];
    }
    const count = this.world.collectContactDiagnostics();
    if (count <= 0) return [];
    if (!this.syncDiagViews()) return [];
    if (
      this._diagContactInts.length < count * 5 ||
      this._diagContactFloats.length < count * 16
    ) {
      this.syncDiagViews(true);
    }
    const ints = this._diagContactInts;
    const floats = this._diagContactFloats;
    const out: DiagnosticContactPoint[] = new Array(count);
    for (let i = 0; i < count; i++) {
      const ib = i * 5;
      const fb = i * 16;
      out[i] = {
        bodyIdA: this.resolveBodyExternalId(ints[ib + 0]),
        bodyIdB: this.resolveBodyExternalId(ints[ib + 1]),
        fixtureIdA: this.resolveFixtureExternalId(ints[ib + 2]),
        fixtureIdB: this.resolveFixtureExternalId(ints[ib + 3]),
        contactKey: ints[ib + 4],
        point: { x: floats[fb + 0], y: floats[fb + 1], z: floats[fb + 2] },
        normal: { x: floats[fb + 3], y: floats[fb + 4], z: floats[fb + 5] },
        depth: floats[fb + 6],
        normalImpulse: floats[fb + 7],
        tangentImpulse1: floats[fb + 8],
        tangentImpulse2: floats[fb + 9],
        tangent1: {
          x: floats[fb + 10],
          y: floats[fb + 11],
          z: floats[fb + 12],
        },
        tangent2: {
          x: floats[fb + 13],
          y: floats[fb + 14],
          z: floats[fb + 15],
        },
      };
    }
    return out;
  }

  getDiagnosticIslands(): DiagnosticIslandEntry[] {
    if (!this.getDiagnosticsEnabled() || !this.world.collectIslandDiagnostics) {
      return [];
    }
    const count = this.world.collectIslandDiagnostics();
    if (count <= 0) return [];
    if (!this.syncDiagViews()) return [];
    if (this._diagIslandInts.length < count * 4) {
      this.syncDiagViews(true);
    }
    const ints = this._diagIslandInts;
    const out: DiagnosticIslandEntry[] = new Array(count);
    for (let i = 0; i < count; i++) {
      const ib = i * 4;
      const internalId = ints[ib + 0];
      out[i] = {
        bodyId: this.resolveBodyExternalId(internalId),
        internalId,
        islandIndex: ints[ib + 1],
        isSleeping: ints[ib + 2] !== 0,
        islandBodyCount: ints[ib + 3],
      };
    }
    return out;
  }

  getDiagnosticBvhNodes(): DiagnosticBvhNode[] {
    if (!this.getDiagnosticsEnabled() || !this.world.collectBvhDiagnostics) {
      return [];
    }
    const count = this.world.collectBvhDiagnostics();
    if (count <= 0) return [];
    if (!this.syncDiagViews()) return [];
    if (
      this._diagBvhInts.length < count * 6 ||
      this._diagBvhFloats.length < count * 6
    ) {
      this.syncDiagViews(true);
    }
    const ints = this._diagBvhInts;
    const floats = this._diagBvhFloats;
    const out: DiagnosticBvhNode[] = new Array(count);
    for (let i = 0; i < count; i++) {
      const ib = i * 6;
      const fb = i * 6;
      const isLeaf = ints[ib + 3] !== 0;
      const rawBodyId = ints[ib + 4];
      const rawFixId = ints[ib + 5];
      out[i] = {
        nodeIndex: ints[ib + 0],
        depth: ints[ib + 1],
        height: ints[ib + 2],
        isLeaf,
        bodyId: rawBodyId >= 0 ? this.resolveBodyExternalId(rawBodyId) : null,
        fixtureId:
          rawFixId >= 0 ? this.resolveFixtureExternalId(rawFixId) : null,
        min: { x: floats[fb + 0], y: floats[fb + 1], z: floats[fb + 2] },
        max: { x: floats[fb + 3], y: floats[fb + 4], z: floats[fb + 5] },
      };
    }
    return out;
  }

  getDiagnosticInertiaAxes(): DiagnosticInertiaAxes[] {
    if (
      !this.getDiagnosticsEnabled() ||
      !this.world.collectInertiaDiagnostics
    ) {
      return [];
    }
    const count = this.world.collectInertiaDiagnostics();
    if (count <= 0) return [];
    if (!this.syncDiagViews()) return [];
    if (
      this._diagInertiaInts.length < count ||
      this._diagInertiaFloats.length < count * 16
    ) {
      this.syncDiagViews(true);
    }
    const ints = this._diagInertiaInts;
    const floats = this._diagInertiaFloats;
    const out: DiagnosticInertiaAxes[] = new Array(count);
    for (let i = 0; i < count; i++) {
      const internalId = ints[i];
      const fb = i * 16;
      out[i] = {
        bodyId: this.resolveBodyExternalId(internalId),
        internalId,
        center: { x: floats[fb + 0], y: floats[fb + 1], z: floats[fb + 2] },
        mass: floats[fb + 3],
        axisX: { x: floats[fb + 4], y: floats[fb + 5], z: floats[fb + 6] },
        axisY: { x: floats[fb + 8], y: floats[fb + 9], z: floats[fb + 10] },
        axisZ: { x: floats[fb + 12], y: floats[fb + 13], z: floats[fb + 14] },
        moments: [floats[fb + 7], floats[fb + 11], floats[fb + 15]],
      };
    }
    return out;
  }

  getDiagnosticAerodynamics(): DiagnosticAeroVector[] {
    if (!this.getDiagnosticsEnabled() || !this.world.getAeroDiagnosticCount) {
      return [];
    }
    const count = this.world.getAeroDiagnosticCount();
    if (count <= 0) return [];
    if (!this.syncDiagViews()) return [];
    if (
      this._diagAeroInts.length < count * 2 ||
      this._diagAeroFloats.length < count * 16
    ) {
      this.syncDiagViews(true);
    }
    const ints = this._diagAeroInts;
    const floats = this._diagAeroFloats;
    const out: DiagnosticAeroVector[] = new Array(count);
    for (let i = 0; i < count; i++) {
      const ib = i * 2;
      const fb = i * 16;
      const kindCode = ints[ib + 1];
      const kind: DiagnosticAeroVector["kind"] =
        kindCode === 2
          ? "liftingSurface"
          : kindCode === 1
            ? "dragPanel"
            : "autoDrag";
      out[i] = {
        bodyId: this.resolveBodyExternalId(ints[ib + 0]),
        kind,
        worldPos: { x: floats[fb + 0], y: floats[fb + 1], z: floats[fb + 2] },
        liftForce: { x: floats[fb + 3], y: floats[fb + 4], z: floats[fb + 5] },
        dragForce: { x: floats[fb + 6], y: floats[fb + 7], z: floats[fb + 8] },
        relVelocity: {
          x: floats[fb + 9],
          y: floats[fb + 10],
          z: floats[fb + 11],
        },
        alpha: floats[fb + 12],
        cl: floats[fb + 13],
        cd: floats[fb + 14],
        area: floats[fb + 15],
      };
    }
    return out;
  }

  getDiagnosticBuoyancy(): DiagnosticBuoyancyEntry[] {
    if (
      !this.getDiagnosticsEnabled() ||
      !this.world.getBuoyancyDiagnosticCount
    ) {
      return [];
    }
    const count = this.world.getBuoyancyDiagnosticCount();
    if (count <= 0) return [];
    if (!this.syncDiagViews()) return [];
    if (
      this._diagBuoyancyInts.length < count ||
      this._diagBuoyancyFloats.length < count * 14
    ) {
      this.syncDiagViews(true);
    }
    const ints = this._diagBuoyancyInts;
    const floats = this._diagBuoyancyFloats;
    const out: DiagnosticBuoyancyEntry[] = new Array(count);
    for (let i = 0; i < count; i++) {
      const fb = i * 14;
      out[i] = {
        bodyId: this.resolveBodyExternalId(ints[i]),
        volume: floats[fb + 0],
        fraction: floats[fb + 1],
        cob: { x: floats[fb + 2], y: floats[fb + 3], z: floats[fb + 4] },
        buoyantForce: {
          x: floats[fb + 5],
          y: floats[fb + 6],
          z: floats[fb + 7],
        },
        rightingTorque: {
          x: floats[fb + 8],
          y: floats[fb + 9],
          z: floats[fb + 10],
        },
        dragForce: {
          x: floats[fb + 11],
          y: floats[fb + 12],
          z: floats[fb + 13],
        },
      };
    }
    return out;
  }

  // --- Memory Accounting ---
  getMemoryUsage(): number {
    const wasmHeap = this._wasmMemoryGetter?.() || 0;
    let jsOverhead = JS_OVERHEAD.OBJECT_BASE + JS_OVERHEAD.BUFFER_VIEW * 4;
    jsOverhead += estimateMapMemory(this.bodiesById);
    jsOverhead += estimateMapMemory(this.bodiesByInternalId);
    jsOverhead += estimateMapMemory(this.fixturesById);
    jsOverhead += estimateMapMemory(this.fixturesByInternalId);
    jsOverhead += estimateMapMemory(this.jointsById);
    jsOverhead += estimateMapMemory(this.jointsByInternalId);
    for (const id in this.bodiesByInternalId)
      jsOverhead += this.bodiesByInternalId[id].getMemoryUsage();
    for (const id in this.fixturesByInternalId)
      jsOverhead += this.fixturesByInternalId[id].getMemoryUsage();
    for (const id in this.jointsByInternalId)
      jsOverhead += this.jointsByInternalId[id].getMemoryUsage();
    return wasmHeap + jsOverhead;
  }

  /** Last completed step's copied events, ordered by internal joint ID. */
  getJointBreaks(): readonly JointBreakEvent[] {
    return this.jointBreaks;
  }

  private collectJointBreaks() {
    this.detachedJointIds.clear();
    const count = this.world.getJointBreakCount?.() ?? 0;
    if (!count) {
      if (this.jointBreaks.length) this.jointBreaks = [];
      return;
    }
    const modes = ["force", "torque", "impulse", "angularImpulse"] as const;
    // Copy all IDs before cascading removals can detach dependent gears.
    const events = Array.from({ length: count }, (_, index) => {
      const sample = this.world.getJointBreak(index);
      return {
        ...sample,
        mode: modes[sample.mode],
        step: this.stepCount,
        internalJointId: sample.jointId,
        jointId: this.jointsByInternalId[sample.jointId]?.id ?? sample.jointId,
      };
    });
    this.jointBreaks = events;
    for (const event of events) {
      const joint = this.jointsByInternalId[event.internalJointId];
      if (event.autoRemove && joint) this.removeJointInternal(joint);
    }
  }

  // --- Main Simulation Step ---
  step() {
    this.world.step();
    this.lastStepInvDt = this.invDt;
    this.stepCount++;
    this.refreshViews();

    this.collectJointBreaks();
    const breaks = this.jointBreaks;
    if (this.onContactImpulse) {
      for (const contact of this.getContacts()) {
        if (contact.normalImpulse > 0) this.onContactImpulse?.(contact);
      }
    }

    const eventCount = this.world.getEventCount();
    if (eventCount > 0) {
      const eventData = this.world.getEventData();
      const events = new Float32Array(eventCount * 6);
      for (let i = 0; i < events.length; i++) events[i] = eventData[i];

      for (let i = 0; i < eventCount; i++) {
        const type = events[i * 6];
        const internalIdA = events[i * 6 + 1];
        const internalIdB = events[i * 6 + 2];
        const internalFIdA = events[i * 6 + 3];
        const internalFIdB = events[i * 6 + 4];
        const impulse = events[i * 6 + 5];

        const bodyA = this.bodiesByInternalId[internalIdA];
        const bodyB = this.bodiesByInternalId[internalIdB];
        const fixtureA = this.fixturesByInternalId[internalFIdA];
        const fixtureB = this.fixturesByInternalId[internalFIdB];
        if (!bodyA || (internalIdB !== 0 && !bodyB)) continue;

        const idA = bodyA.id;
        const idB = bodyB?.id;
        const fIdA = fixtureA?.id;
        const fIdB = fixtureB?.id;

        if (type === 0 && this.onCollisionStart)
          this.onCollisionStart(idA, idB, fIdA, fIdB, impulse);
        else if (type === 1 && this.onCollisionEnd)
          this.onCollisionEnd(idA, idB, fIdA, fIdB);
        else if (type === 2 && this.onSleep) this.onSleep(idA);
        else if (type === 3 && this.onWake) this.onWake(idA);
      }
    }
    if (this.onJointBreak)
      for (const event of breaks) this.onJointBreak?.(event);
  }
}
