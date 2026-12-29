import type { LoadSource } from "./Load.js";
import type { BuoyancyOptions, Submersion } from "./Buoyancy.js";
import type {
  AerodynamicsOptions,
  DragSurface3D,
  LiftingSurface3D,
  SurfaceDeflection,
} from "./Aerodynamics.js";
import {
  BODY_TYPE_OFFSET,
  BODY_FLAGS_OFFSET,
  BODY_X_OFFSET,
  BODY_Y_OFFSET,
  BODY_Z_OFFSET,
  BODY_QX_OFFSET,
  BODY_QY_OFFSET,
  BODY_QZ_OFFSET,
  BODY_QW_OFFSET,
  BODY_VX_OFFSET,
  BODY_VY_OFFSET,
  BODY_VZ_OFFSET,
  BODY_WX_OFFSET,
  BODY_WY_OFFSET,
  BODY_WZ_OFFSET,
  BODY_MASS_OFFSET,
  BODY_INV_MASS_OFFSET,
  BODY_G_SCALE_OFFSET,
  BODY_DAMPING_OFFSET,
  BODY_ANGULAR_DAMPING_OFFSET,
  BODY_INV_IX_OFFSET,
  BODY_INV_IY_OFFSET,
  BODY_INV_IZ_OFFSET,
  BODY_INV_IXY_OFFSET,
  BODY_INV_IXZ_OFFSET,
  BODY_INV_IYZ_OFFSET,
  BODY_W_INV_IXX_OFFSET,
  BODY_W_INV_IYY_OFFSET,
  BODY_W_INV_IZZ_OFFSET,
  BODY_W_INV_IXY_OFFSET,
  BODY_W_INV_IXZ_OFFSET,
  BODY_W_INV_IYZ_OFFSET,
  BODY_FX_OFFSET,
  BODY_FY_OFFSET,
  BODY_FZ_OFFSET,
  BODY_TX_OFFSET,
  BODY_TY_OFFSET,
  BODY_TZ_OFFSET,
  BODY_IX_OFFSET,
  BODY_IY_OFFSET,
  BODY_IZ_OFFSET,
  BODY_IAX_OFFSET,
  BODY_IAY_OFFSET,
  BODY_IAZ_OFFSET,
  BODY_NFX_OFFSET,
  BODY_NFY_OFFSET,
  BODY_NFZ_OFFSET,
  BODY_NTX_OFFSET,
  BODY_NTY_OFFSET,
  BODY_NTZ_OFFSET,
  BODY_NIX_OFFSET,
  BODY_NIY_OFFSET,
  BODY_NIZ_OFFSET,
  BODY_NIAX_OFFSET,
  BODY_NIAY_OFFSET,
  BODY_NIAZ_OFFSET,
  BODY_PREV_X_OFFSET,
  BODY_PREV_Y_OFFSET,
  BODY_PREV_Z_OFFSET,
  BODY_PREV_QX_OFFSET,
  BODY_PREV_QY_OFFSET,
  BODY_PREV_QZ_OFFSET,
  BODY_PREV_QW_OFFSET,
  BODY_TYPES,
  IS_SLEEPING,
  IS_DISABLED,
  WANTS_EVENTS,
  MAX_BODIES,
} from "./constants.js";
import { RowView } from "./BufferAccessor.js";
import type { World, Joint } from "./world.js";
import { Fixture } from "./Fixture.js";
import type {
  BodyOptions,
  FixtureOptions,
  Vec3Like,
  QuatLike,
} from "./types.js";
import {
  JS_OVERHEAD,
  estimateStringMemory,
  estimateArrayMemory,
} from "./MemoryEstimator.js";

function quatRotate(q: QuatLike, v: Vec3Like): Vec3Like {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
}

export interface InertiaTensor {
  xx: number;
  yy: number;
  zz: number;
  xy: number;
  xz: number;
  yz: number;
}

/** Center is a displacement from the current COM in body-local coordinates. */
export type MassProperties = {
  mass: number;
  centerOfMass: Vec3Like;
} & (
  | {
      inertiaTensor: InertiaTensor;
      principalMoments?: never;
      principalFrame?: never;
    }
  | {
      inertiaTensor?: never;
      principalMoments: Vec3Like;
      principalFrame: QuatLike;
    }
);

function principalTensor(m: Vec3Like, frame: QuatLike): InertiaTensor {
  const { x, y, z, w } = frame;
  const length = Math.hypot(x, y, z, w);
  if (!Number.isFinite(length) || length === 0)
    throw new RangeError("Invalid principal frame");
  const q = { x: x / length, y: y / length, z: z / length, w: w / length };
  const a = quatRotate(q, { x: 1, y: 0, z: 0 });
  const b = quatRotate(q, { x: 0, y: 1, z: 0 });
  const c = quatRotate(q, { x: 0, y: 0, z: 1 });
  const entry = (i: "x" | "y" | "z", j: "x" | "y" | "z") =>
    m.x * a[i] * a[j] + m.y * b[i] * b[j] + m.z * c[i] * c[j];
  return {
    xx: entry("x", "x"),
    yy: entry("y", "y"),
    zz: entry("z", "z"),
    xy: entry("x", "y"),
    xz: entry("x", "z"),
    yz: entry("y", "z"),
  };
}

export class Body {
  _externalId: number | undefined;
  internalId: number;
  index: number;
  world: World;
  fixtures: Fixture[] = [];
  joints: Joint[] = [];
  color?: string;

  private floats: RowView<Float32Array>;
  private ints: RowView<Int32Array>;

  constructor(
    index: number,
    world: World,
    internalId: number,
    externalId: number | undefined,
  ) {
    this.index = index;
    this.world = world;
    this.internalId = internalId;
    this._externalId = externalId;

    this.floats = new RowView(
      () => this.world.liveBodyFloatData,
      MAX_BODIES,
      () => this.index,
    );
    this.ints = new RowView(
      () => this.world.liveBodyIntData,
      MAX_BODIES,
      () => this.index,
    );
  }

  getLoads() {
    return this.world
      .getLoads()
      .filter((row) => row.internalBodyId === this.internalId);
  }

  /** Filter the last step's live samples by internal body identity. */
  getContacts() {
    return this.world
      .getContacts()
      .filter(
        (c) =>
          c.internalBodyIdA === this.internalId ||
          c.internalBodyIdB === this.internalId,
      );
  }

  get id() {
    return this._externalId;
  }

  /** @internal */
  static create(
    world: World,
    internalId: number,
    externalId: number | undefined,
    options: BodyOptions,
  ): Body {
    const { fixtures, shape, id, aerodynamics, buoyancy, color, ...rest } =
      options;
    if (
      aerodynamics &&
      rest.type !== undefined &&
      rest.type !== BODY_TYPES.DYNAMIC_OBJECT
    ) {
      throw new TypeError("Aerodynamics requires a dynamic body");
    }
    const index = world.world.createBody(internalId, rest);
    world.refreshViews();
    const body = new Body(index, world, internalId, externalId);
    body.color = color;

    if (fixtures) {
      for (const fOpt of fixtures) {
        Fixture.create(body, fOpt);
      }
    }
    if (shape !== undefined) {
      const { fixtureId, ...fixtureRest } = rest as any;
      Fixture.create(body, {
        ...fixtureRest,
        shape,
        id: fixtureId,
      } as FixtureOptions);
    }

    if (buoyancy) {
      const bOpts = buoyancy === true ? {} : buoyancy;
      world.world.setBuoyancy(
        internalId,
        bOpts.linearDrag ?? 0,
        bOpts.angularDrag ?? 0,
      );
    }
    if (aerodynamics) {
      const aOpts = aerodynamics === true ? {} : aerodynamics;
      world.world.setAutomaticDrag(
        internalId,
        aOpts.cd ?? 1.0,
        aOpts.referenceArea ?? 0.0,
        aOpts.shear ?? 0.0,
      );
    }
    return body;
  }

  private get cppBody() {
    return this.world.world.getBody(this.internalId);
  }

  createFixture(
    options: FixtureOptions | FixtureOptions[],
  ): Fixture | Fixture[] {
    if (Array.isArray(options)) {
      return options.map((opt) => Fixture.create(this, opt));
    }
    return Fixture.create(this, options);
  }

  get type() {
    return this.ints.get(BODY_TYPE_OFFSET);
  }
  get flags() {
    return this.ints.get(BODY_FLAGS_OFFSET);
  }
  /** Disabled bodies keep their identity and pose but leave the simulation and queries. */
  isEnabled(): boolean {
    return (this.flags & IS_DISABLED) === 0;
  }

  /** Change participation between steps. Re-enabling wakes the body. */
  setEnabled(enabled: boolean): void {
    this.cppBody?.setEnabled(enabled);
  }

  get isSleeping() {
    return (this.flags & IS_SLEEPING) !== 0;
  }

  get wantsEvents() {
    return (this.flags & WANTS_EVENTS) !== 0;
  }
  set wantsEvents(v: boolean) {
    if (v)
      this.ints.set(
        BODY_FLAGS_OFFSET,
        this.ints.get(BODY_FLAGS_OFFSET) | WANTS_EVENTS,
      );
    else
      this.ints.set(
        BODY_FLAGS_OFFSET,
        this.ints.get(BODY_FLAGS_OFFSET) & ~WANTS_EVENTS,
      );
  }

  // Position
  get x() {
    return this.floats.get(BODY_X_OFFSET);
  }
  set x(v: number) {
    this.cppBody?.setX(v);
  }
  get y() {
    return this.floats.get(BODY_Y_OFFSET);
  }
  set y(v: number) {
    this.cppBody?.setY(v);
  }
  get z() {
    return this.floats.get(BODY_Z_OFFSET);
  }
  set z(v: number) {
    this.cppBody?.setZ(v);
  }

  // Orientation quaternion
  get qx() {
    return this.floats.get(BODY_QX_OFFSET);
  }
  get qy() {
    return this.floats.get(BODY_QY_OFFSET);
  }
  get qz() {
    return this.floats.get(BODY_QZ_OFFSET);
  }
  get qw() {
    return this.floats.get(BODY_QW_OFFSET);
  }
  get orientation(): QuatLike {
    return { x: this.qx, y: this.qy, z: this.qz, w: this.qw };
  }
  setOrientation(qx: number, qy: number, qz: number, qw: number) {
    this.cppBody?.setOrientation(qx, qy, qz, qw);
  }

  // Linear velocity
  get vx() {
    return this.floats.get(BODY_VX_OFFSET);
  }
  set vx(v: number) {
    this.floats.set(BODY_VX_OFFSET, v);
    this.wakeUp();
  }
  get vy() {
    return this.floats.get(BODY_VY_OFFSET);
  }
  set vy(v: number) {
    this.floats.set(BODY_VY_OFFSET, v);
    this.wakeUp();
  }
  get vz() {
    return this.floats.get(BODY_VZ_OFFSET);
  }
  set vz(v: number) {
    this.floats.set(BODY_VZ_OFFSET, v);
    this.wakeUp();
  }

  // Angular velocity (world rad/s)
  get wx() {
    return this.floats.get(BODY_WX_OFFSET);
  }
  set wx(v: number) {
    this.floats.set(BODY_WX_OFFSET, v);
    this.wakeUp();
  }
  get wy() {
    return this.floats.get(BODY_WY_OFFSET);
  }
  set wy(v: number) {
    this.floats.set(BODY_WY_OFFSET, v);
    this.wakeUp();
  }
  get wz() {
    return this.floats.get(BODY_WZ_OFFSET);
  }
  set wz(v: number) {
    this.floats.set(BODY_WZ_OFFSET, v);
    this.wakeUp();
  }

  // Mass & dynamics scalars
  get mass() {
    return this.floats.get(BODY_MASS_OFFSET);
  }
  set mass(v: number) {
    this.cppBody?.setMass(v);
  }
  /**
   * Replace the mass and inertia about a new COM between steps. Preserves
   * material point positions and velocities. Invalid updates throw atomically.
   */
  setMassProperties(properties: MassProperties): void {
    if (this.world.bodiesByInternalId[this.internalId] !== this)
      throw new Error("Body no longer belongs to this world");
    const {
      mass,
      centerOfMass,
      inertiaTensor,
      principalMoments,
      principalFrame,
    } = properties;
    const tensor =
      inertiaTensor ?? principalTensor(principalMoments!, principalFrame!);
    if (inertiaTensor && (principalMoments || principalFrame))
      throw new TypeError("Choose a tensor or principal moments and frame");
    if (!this.cppBody?.setMassProperties(mass, centerOfMass, tensor))
      throw new RangeError(
        "Expected a dynamic body with valid mass, center and inertia",
      );

    // Wrappers store their own local anchors for rendering and snapshot metadata.
    for (const joint of this.joints) {
      if (!("anchorA" in joint)) continue;
      const native = this.world.world.getJoint(joint.internalId);
      if (!native) continue;
      if (joint.bodyA === this) joint.anchorA = native.getLocalAnchorA();
      if (joint.bodyB === this) joint.anchorB = native.getLocalAnchorB();
    }
  }

  get invMass() {
    return this.floats.get(BODY_INV_MASS_OFFSET);
  }

  get localInverseInertia(): Vec3Like {
    return {
      x: this.floats.get(BODY_INV_IX_OFFSET),
      y: this.floats.get(BODY_INV_IY_OFFSET),
      z: this.floats.get(BODY_INV_IZ_OFFSET),
    };
  }

  /** Six entries of the symmetric inverse inertia about the body origin. */
  get localInverseInertiaTensor(): InertiaTensor {
    return {
      xx: this.floats.get(BODY_INV_IX_OFFSET),
      yy: this.floats.get(BODY_INV_IY_OFFSET),
      zz: this.floats.get(BODY_INV_IZ_OFFSET),
      xy: this.floats.get(BODY_INV_IXY_OFFSET),
      xz: this.floats.get(BODY_INV_IXZ_OFFSET),
      yz: this.floats.get(BODY_INV_IYZ_OFFSET),
    };
  }

  /** Local inertia in kg·m². A body without angular response returns zeros. */
  get localInertiaTensor(): InertiaTensor {
    const { xx, yy, zz, xy, xz, yz } = this.localInverseInertiaTensor;
    const a = yy * zz - yz * yz;
    const b = xz * yz - xy * zz;
    const c = xy * yz - xz * yy;
    const det = xx * a + xy * b + xz * c;
    if (!(det > 0)) return { xx: 0, yy: 0, zz: 0, xy: 0, xz: 0, yz: 0 };
    return {
      xx: a / det,
      yy: (xx * zz - xz * xz) / det,
      zz: (xx * yy - xy * xy) / det,
      xy: b / det,
      xz: c / det,
      yz: (xy * xz - xx * yz) / det,
    };
  }

  /** ½ ωᵀ I ω in joules, including the off-diagonal coupling terms. */
  get rotationalKineticEnergy(): number {
    const { x, y, z } = this.worldDirectionToLocal({
      x: this.wx,
      y: this.wy,
      z: this.wz,
    });
    const t = this.localInertiaTensor;
    return (
      0.5 * (t.xx * x * x + t.yy * y * y + t.zz * z * z) +
      t.xy * x * y +
      t.xz * x * z +
      t.yz * y * z
    );
  }

  get worldInverseInertia(): InertiaTensor {
    return {
      xx: this.floats.get(BODY_W_INV_IXX_OFFSET),
      yy: this.floats.get(BODY_W_INV_IYY_OFFSET),
      zz: this.floats.get(BODY_W_INV_IZZ_OFFSET),
      xy: this.floats.get(BODY_W_INV_IXY_OFFSET),
      xz: this.floats.get(BODY_W_INV_IXZ_OFFSET),
      yz: this.floats.get(BODY_W_INV_IYZ_OFFSET),
    };
  }

  get gScale() {
    return this.floats.get(BODY_G_SCALE_OFFSET);
  }
  set gScale(v: number) {
    this.floats.set(BODY_G_SCALE_OFFSET, v);
  }

  get linearDamping() {
    return this.floats.get(BODY_DAMPING_OFFSET);
  }
  set linearDamping(v: number) {
    this.floats.set(BODY_DAMPING_OFFSET, v);
  }
  get angularDamping() {
    return this.floats.get(BODY_ANGULAR_DAMPING_OFFSET);
  }
  set angularDamping(v: number) {
    this.floats.set(BODY_ANGULAR_DAMPING_OFFSET, v);
  }

  // Previous transform for interpolation
  get prevX() {
    return this.floats.get(BODY_PREV_X_OFFSET);
  }
  get prevY() {
    return this.floats.get(BODY_PREV_Y_OFFSET);
  }
  get prevZ() {
    return this.floats.get(BODY_PREV_Z_OFFSET);
  }
  get prevQx() {
    return this.floats.get(BODY_PREV_QX_OFFSET);
  }
  get prevQy() {
    return this.floats.get(BODY_PREV_QY_OFFSET);
  }
  get prevQz() {
    return this.floats.get(BODY_PREV_QZ_OFFSET);
  }
  get prevQw() {
    return this.floats.get(BODY_PREV_QW_OFFSET);
  }

  // Diagnostic force/impulse fields
  get fx() {
    return this.floats.get(BODY_FX_OFFSET);
  }
  get fy() {
    return this.floats.get(BODY_FY_OFFSET);
  }
  get fz() {
    return this.floats.get(BODY_FZ_OFFSET);
  }
  get tx() {
    return this.floats.get(BODY_TX_OFFSET);
  }
  get ty() {
    return this.floats.get(BODY_TY_OFFSET);
  }
  get tz() {
    return this.floats.get(BODY_TZ_OFFSET);
  }
  get ix() {
    return this.floats.get(BODY_IX_OFFSET);
  }
  get iy() {
    return this.floats.get(BODY_IY_OFFSET);
  }
  get iz() {
    return this.floats.get(BODY_IZ_OFFSET);
  }
  get iax() {
    return this.floats.get(BODY_IAX_OFFSET);
  }
  get iay() {
    return this.floats.get(BODY_IAY_OFFSET);
  }
  get iaz() {
    return this.floats.get(BODY_IAZ_OFFSET);
  }

  getCCDEnabled(): boolean {
    return this.cppBody?.getCCDEnabled() ?? false;
  }
  setCCDEnabled(enabled: boolean): void {
    this.cppBody?.setCCDEnabled(enabled);
  }

  get canSleep() {
    return this.cppBody?.canSleep ?? true;
  }
  set canSleep(v: boolean) {
    const cppObj = this.cppBody;
    if (cppObj) cppObj.canSleep = v;
  }

  get sleepTimeRequired() {
    return this.cppBody?.sleepTimeRequired ?? 1.0;
  }
  set sleepTimeRequired(v: number) {
    const cppObj = this.cppBody;
    if (cppObj) cppObj.sleepTimeRequired = v;
  }

  // Fluids
  setAerodynamics(options: boolean | AerodynamicsOptions) {
    if (options === false) {
      this.world.world.disableAerodynamics(this.internalId);
    } else {
      const opts = options === true ? {} : options;
      if (
        !this.world.world.setAutomaticDrag(
          this.internalId,
          opts.cd ?? 1.0,
          opts.referenceArea ?? 0.0,
          opts.shear ?? 0.0,
        )
      ) {
        throw new TypeError("Aerodynamics requires a dynamic body");
      }
    }
  }

  setDragSurfaces(cd: number, surfaces: DragSurface3D[], shear = 0.0) {
    if (
      !this.world.world.setDragSurfaces(this.internalId, cd, surfaces, shear)
    ) {
      throw new TypeError("Drag surfaces require a dynamic body");
    }
  }

  setLiftingSurfaces(wings: LiftingSurface3D[]) {
    for (const wing of wings) {
      if (wing.id !== undefined) this.validateSurfaceId(wing.id);
      if (
        wing.hingeAxis &&
        Math.hypot(wing.hingeAxis.x, wing.hingeAxis.y, wing.hingeAxis.z) === 0
      )
        throw new RangeError("Hinge axis must be nonzero");
    }
    if (!this.world.world.setLiftingSurfaces(this.internalId, wings)) {
      throw new TypeError(
        "Lifting surfaces require a dynamic body, unique IDs, valid geometry and ordered polars",
      );
    }
  }

  private validateSurfaceId(id: number) {
    if (!Number.isInteger(id) || id < 0 || id > 0x7fffffff)
      throw new RangeError("Invalid surface ID");
  }

  getSurfaceDeflection(id: number) {
    this.validateSurfaceId(id);
    const angle = this.world.world.getSurfaceDeflection(this.internalId, id);
    if (!Number.isFinite(angle)) throw new RangeError("Unknown surface ID");
    return angle;
  }

  /** Set an achieved angle in radians without replacing the wing or its polars. */
  setSurfaceDeflection(id: number, angle: number) {
    this.validateSurfaceId(id);
    if (
      !Number.isFinite(Math.fround(angle)) ||
      !this.world.world.setSurfaceDeflection(this.internalId, id, angle)
    )
      throw new RangeError("Unknown surface ID or non-finite angle");
  }

  /** Validate the whole batch before updating any surface. Last command wins. */
  setSurfaceDeflections(commands: readonly SurfaceDeflection[]) {
    for (const { id, angle } of commands) {
      this.getSurfaceDeflection(id);
      if (!Number.isFinite(Math.fround(angle)))
        throw new RangeError("Invalid deflection");
    }
    for (const { id, angle } of commands) this.setSurfaceDeflection(id, angle);
  }

  getSurfaceLoads() {
    return this.world
      .getSurfaceLoads()
      .filter((row) => row.internalBodyId === this.internalId);
  }

  setBuoyancy(options: true | BuoyancyOptions = true) {
    const opts = options === true ? {} : options;
    if (
      !this.world.world.setBuoyancy(
        this.internalId,
        opts.linearDrag ?? 0,
        opts.angularDrag ?? 0,
      )
    ) {
      throw new TypeError("Buoyancy requires a dynamic body");
    }
  }

  clearBuoyancy() {
    this.world.world.clearBuoyancy(this.internalId);
  }

  get submersion(): Submersion {
    return this.world.world.getSubmersion(this.internalId);
  }

  recomputeMassProperties() {
    const cppObj = this.cppBody;
    if (cppObj) {
      cppObj.recomputeMassProperties();
      this.world.refreshViews();
    }
  }

  wakeUp() {
    this.cppBody?.wakeUp();
  }
  sleep() {
    this.cppBody?.sleep();
  }
  forceWakeUp() {
    this.cppBody?.forceWakeUp();
  }

  private recordLoad(
    kind: number,
    x: number,
    y: number,
    z: number,
    source?: LoadSource,
    rx = 0,
    ry = 0,
    rz = 0,
  ) {
    const id = source?.sourceId ?? -1;
    if (
      source?.sourceId !== undefined &&
      (!Number.isInteger(id) || id < 0 || id > 0x7fffffff)
    )
      throw new RangeError(
        "sourceId must be a nonnegative signed 32-bit integer",
      );
    let fixtureId = -1;
    if (source?.fixtureId !== undefined) {
      const fixture = this.world.fixturesById[source.fixtureId];
      if (!fixture || fixture.body !== this)
        throw new RangeError("Unknown fixture ID on this body");
      fixtureId = fixture.internalId;
    }
    if (this.world.getLoadReportingEnabled())
      this.world.world.recordAppliedLoad(
        this.internalId,
        kind,
        x,
        y,
        z,
        rx,
        ry,
        rz,
        fixtureId,
        id,
      );
  }

  /** World force and world point. The initial world-space lever arm is held for one step. */
  applyForceAtPoint(force: Vec3Like, point: Vec3Like, source?: LoadSource) {
    if (!this.isEnabled()) return;
    const rx = point.x - this.x,
      ry = point.y - this.y,
      rz = point.z - this.z;
    const { x, y, z } = force;
    this.recordLoad(0, x, y, z, source, rx, ry, rz);
    this.floats.add(BODY_NFX_OFFSET, x);
    this.floats.add(BODY_NFY_OFFSET, y);
    this.floats.add(BODY_NFZ_OFFSET, z);
    this.floats.add(BODY_NTX_OFFSET, ry * z - rz * y);
    this.floats.add(BODY_NTY_OFFSET, rz * x - rx * z);
    this.floats.add(BODY_NTZ_OFFSET, rx * y - ry * x);
    this.wakeUp();
  }

  // Zero-copy queued forces, torques, and impulses (mirrors Gearbox2D)
  applyForce(x: number, y: number, z: number, source?: LoadSource) {
    if (!this.isEnabled()) return;
    if (source || this.world.getLoadReportingEnabled())
      this.recordLoad(0, x, y, z, source);
    this.floats.add(BODY_NFX_OFFSET, x);
    this.floats.add(BODY_NFY_OFFSET, y);
    this.floats.add(BODY_NFZ_OFFSET, z);
    this.wakeUp();
  }

  applyTorque(tx: number, ty: number, tz: number, source?: LoadSource) {
    if (!this.isEnabled()) return;
    if (source || this.world.getLoadReportingEnabled())
      this.recordLoad(1, tx, ty, tz, source);
    this.floats.add(BODY_NTX_OFFSET, tx);
    this.floats.add(BODY_NTY_OFFSET, ty);
    this.floats.add(BODY_NTZ_OFFSET, tz);
    this.wakeUp();
  }

  applyImpulse(
    x: number,
    y: number,
    z: number,
    px = 0,
    py = 0,
    pz = 0,
    source?: LoadSource,
  ) {
    if (!this.isEnabled()) return;
    if (source || this.world.getLoadReportingEnabled())
      this.recordLoad(2, x, y, z, source, px, py, pz);
    this.floats.add(BODY_NIX_OFFSET, x);
    this.floats.add(BODY_NIY_OFFSET, y);
    this.floats.add(BODY_NIZ_OFFSET, z);
    if (px !== 0 || py !== 0 || pz !== 0) {
      // r x J
      this.floats.add(BODY_NIAX_OFFSET, py * z - pz * y);
      this.floats.add(BODY_NIAY_OFFSET, pz * x - px * z);
      this.floats.add(BODY_NIAZ_OFFSET, px * y - py * x);
    }
    this.wakeUp();
  }

  applyAngularImpulse(ix: number, iy: number, iz: number, source?: LoadSource) {
    if (!this.isEnabled()) return;
    if (source || this.world.getLoadReportingEnabled())
      this.recordLoad(3, ix, iy, iz, source);
    this.floats.add(BODY_NIAX_OFFSET, ix);
    this.floats.add(BODY_NIAY_OFFSET, iy);
    this.floats.add(BODY_NIAZ_OFFSET, iz);
    this.wakeUp();
  }

  localToWorld(localPoint: Vec3Like): Vec3Like {
    const rotated = quatRotate(this.orientation, localPoint);
    return {
      x: this.x + rotated.x,
      y: this.y + rotated.y,
      z: this.z + rotated.z,
    };
  }

  worldToLocal(worldPoint: Vec3Like): Vec3Like {
    const d = {
      x: worldPoint.x - this.x,
      y: worldPoint.y - this.y,
      z: worldPoint.z - this.z,
    };
    const conj = { x: -this.qx, y: -this.qy, z: -this.qz, w: this.qw };
    return quatRotate(conj, d);
  }

  worldDirectionToLocal(worldDir: Vec3Like): Vec3Like {
    const conj = { x: -this.qx, y: -this.qy, z: -this.qz, w: this.qw };
    return quatRotate(conj, worldDir);
  }

  getMemoryUsage(): number {
    return (
      JS_OVERHEAD.OBJECT_BASE +
      estimateStringMemory(this.color) +
      estimateArrayMemory(this.fixtures) +
      JS_OVERHEAD.ROW_VIEW * 2
    );
  }
}
