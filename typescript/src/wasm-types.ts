import type { Vec3Like, QuatLike } from "./types.js";

export interface CppBody {
  sleep(): void;
  wakeUp(): void;
  forceWakeUp(): void;
  setEnabled(enabled: boolean): void;
  getCCDEnabled(): boolean;
  setCCDEnabled(enabled: boolean): void;
  canSleep: boolean;
  sleepTimeRequired: number;
  getX(): number;
  setX(x: number): void;
  getY(): number;
  setY(y: number): void;
  getZ(): number;
  setZ(z: number): void;
  setOrientation(qx: number, qy: number, qz: number, qw: number): void;
  setMass(m: number): void;
  setMassProperties(
    mass: number,
    centerOfMass: Vec3Like,
    inertiaTensor: import("./Body.js").InertiaTensor,
  ): boolean;
  recomputeMassProperties(): void;
}

export interface CppFixture {
  setCategoryBits(bits: number): void;
  setMaskBits(bits: number): void;
  setDensity(density: number): void;
  getCategoryBits(): number;
  getMaskBits(): number;
  getDensity(): number;
  setSensor(isSensor: boolean): void;
  setSensorContacts(enabled: boolean): void;
  getSensorContacts(): boolean;
  testPoint(x: number, y: number, z: number): boolean;
}

export interface CppJoint {
  setBreakLimits(
    force: number,
    torque: number,
    impulse: number,
    angularImpulse: number,
    autoRemove: boolean,
  ): boolean;
  getReactionForce(invDt: number): Vec3Like;
  getReactionTorque(invDt: number): Vec3Like;
  getMotorForce(invDt: number): Vec3Like;
  getMotorTorque(invDt: number): Vec3Like;
  getLimitForce(invDt: number): Vec3Like;
  getLimitTorque(invDt: number): Vec3Like;
  setLength(l: number): void;
  getLength(): number;
  setFrequencyHz(f: number): void;
  getFrequencyHz(): number;
  setDampingRatio(d: number): void;
  getDampingRatio(): number;
  setRatio(r: number): void;
  getRatio(): number;
  setLocalAnchorA(a: Vec3Like): void;
  getLocalAnchorA(): Vec3Like;
  setLocalAnchorB(b: Vec3Like): void;
  getLocalAnchorB(): Vec3Like;
  setLimits(lower: number, upper: number, enabled: boolean): void;
  setMotor(speed: number, maxEffort: number, enabled: boolean): void;
  setServo(
    target: number,
    maxSpeed: number,
    maxEffort: number,
    enabled: boolean,
  ): void;
  getMotorWork(): number;
  isMotorStalled(): boolean;
  getJointAngle(): number;
  getJointTranslation(): number;
}

export interface CppForceFieldDef {
  sphere: boolean;
  x: number;
  y: number;
  z: number;
  endX: number;
  endY: number;
  endZ: number;
  fx: number;
  fy: number;
  fz: number;
  filtered: boolean;
  mask: number;
}

export interface CppWorld {
  getLiveBodyFloatData(): Float32Array;
  getLiveBodyIntData(): Int32Array;
  getLiveFixtureFloatData(): Float32Array;
  getLiveFixtureIntData(): Int32Array;
  getEventData(): Float32Array;
  getEventCount(): number;

  createBody(id: number, options: any): number;
  createFixture(
    bodyId: number,
    fixtureId: number,
    options: any,
    recomputeMass: boolean,
  ): number;
  removeObject(id: number): number;
  getBody(id: number): CppBody | null;
  getFixture(id: number): CppFixture | null;
  getBodyCount(): number;
  getFixtureCount(): number;
  findFixtureIndex(id: number): number;

  createConvexHullShape(
    vertices: number[] | Float32Array,
    indices?: number[] | Int32Array | null,
  ): number;
  createTriangleMeshShape(
    vertices: number[] | Float32Array,
    indices: number[] | Int32Array,
  ): number;
  createHeightfieldShape(
    rows: number,
    cols: number,
    cellSizeX: number,
    cellSizeZ: number,
    heights: number[] | Float32Array,
  ): number;
  releaseShape(handle: number): void;

  updateBodyId(oldId: number, newId: number): void;
  updateFixtureId(oldId: number, newId: number): void;
  updateJointId(oldId: number, newId: number): void;
  syncDefragmentedIds(): void;

  createHingeJoint(
    id: number,
    bodyAId: number,
    bodyBId: number,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    axisAx: number,
    axisAy: number,
    axisAz: number,
    axisBx: number,
    axisBy: number,
    axisBz: number,
  ): void;
  createFixedJoint(
    id: number,
    bodyAId: number,
    bodyBId: number,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
  ): void;
  createBallSocketJoint(
    id: number,
    bodyAId: number,
    bodyBId: number,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
  ): void;
  createDistanceJoint(
    id: number,
    bodyAId: number,
    bodyBId: number,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    length: number,
  ): void;
  createSpringJoint(
    id: number,
    bodyAId: number,
    bodyBId: number,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    length: number,
    frequencyHz: number,
    dampingRatio: number,
  ): void;
  createSliderJoint(
    id: number,
    bodyAId: number,
    bodyBId: number,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    axisX: number,
    axisY: number,
    axisZ: number,
  ): void;
  createGearJoint(
    id: number,
    joint1Id: number,
    joint2Id: number,
    ratio: number,
  ): void;
  removeJoint(id: number): void;
  getJointBreakCount(): number;
  getJointBreak(index: number): {
    jointId: number;
    mode: number;
    measuredLoad: number;
    limit: number;
    timeOffset: number;
    duration: number;
    autoRemove: boolean;
  };
  getJoint(id: number): CppJoint | null;

  setWater(
    px: number,
    py: number,
    pz: number,
    nx: number,
    ny: number,
    nz: number,
    density: number,
    drag: boolean,
    vx: number,
    vy: number,
    vz: number,
  ): boolean;
  clearWater(): void;
  setBuoyancy(bodyId: number, linearDrag: number, angularDrag: number): boolean;
  clearBuoyancy(bodyId: number): void;
  getSubmersion(bodyId: number): {
    volume: number;
    fraction: number;
    center: Vec3Like | null;
  };

  setAir(
    vx: number,
    vy: number,
    vz: number,
    density: number,
    speedOfSound: number,
  ): void;
  setAirGrid(
    nx: number,
    ny: number,
    nz: number,
    ox: number,
    oy: number,
    oz: number,
    spacing: number,
    samples: number[] | Float32Array,
    speedOfSound: number,
  ): boolean;
  setAutomaticDrag(
    bodyId: number,
    cd: number,
    referenceArea: number,
    shear: number,
  ): boolean;
  setDragSurfaces(
    bodyId: number,
    cd: number,
    surfaces: any[],
    shear: number,
  ): boolean;
  getSurfaceLoadView(): Uint8Array;
  getSurfaceDeflection(bodyId: number, id: number): number;
  setSurfaceDeflection(bodyId: number, id: number, angle: number): boolean;
  setLiftingSurfaces(bodyId: number, wings: any[]): boolean;
  disableAerodynamics(bodyId: number): void;

  createForceField(def: CppForceFieldDef): number;
  updateForceField(id: number, def: CppForceFieldDef): boolean;
  removeForceField(id: number): boolean;

  queryAABB(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
    mask: number,
    flags: number,
  ): number;
  queryRadius(
    x: number,
    y: number,
    z: number,
    radius: number,
    mask: number,
    flags: number,
  ): number;
  reserveShapeCastBatch(count: number): void;
  shapeCastBatch(count: number, mask: number, flags: number): number;
  raycast(
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
    mask: number,
    flags: number,
    excludeBodyId: number,
  ): number;
  reserveQueryBatch(count: number): void;
  queryRadiusBatch(count: number, mask: number, flags: number): number;
  getQueryHeader(): Int32Array;
  getQueryHitsView(): Int32Array;
  getRayHitsView(): Float32Array;
  getBatchOffsetsView(): Int32Array;
  getBatchInputView(): Float32Array;
  getBatchExcludeView(): Int32Array;

  // Opt-in read-only diagnostics (optional so partial test mocks remain valid)
  setContactReportingEnabled(enabled: boolean): void;
  setLoadReportingEnabled(enabled: boolean): void;
  getLoadReportingEnabled(): boolean;
  getLoadView(): Uint8Array;
  recordAppliedLoad(
    bodyId: number,
    kind: number,
    x: number,
    y: number,
    z: number,
    rx: number,
    ry: number,
    rz: number,
    fixtureId: number,
    sourceId: number,
  ): void;
  getContactReportingEnabled(): boolean;
  getContactIntsView(): Int32Array;
  getContactFloatsView(): Float32Array;
  setDiagnosticsEnabled?(enabled: boolean): void;
  getDiagnosticsEnabled?(): boolean;
  collectContactDiagnostics?(): number;
  collectIslandDiagnostics?(): number;
  collectBvhDiagnostics?(): number;
  collectInertiaDiagnostics?(): number;
  getAeroDiagnosticCount?(): number;
  getBuoyancyDiagnosticCount?(): number;
  getDiagHeader?(): Int32Array;
  getDiagContactIntsView?(): Int32Array;
  getDiagContactFloatsView?(): Float32Array;
  getDiagIslandIntsView?(): Int32Array;
  getDiagBvhIntsView?(): Int32Array;
  getDiagBvhFloatsView?(): Float32Array;
  getDiagInertiaIntsView?(): Int32Array;
  getDiagInertiaFloatsView?(): Float32Array;
  getDiagAeroIntsView?(): Int32Array;
  getDiagAeroFloatsView?(): Float32Array;
  getDiagBuoyancyIntsView?(): Int32Array;
  getDiagBuoyancyFloatsView?(): Float32Array;

  setTimeStep(dt: number): void;
  setGravity(x: number, y: number, z: number): void;
  setVelocityIterations(iters: number): void;
  setPositionIterations(iters: number): void;
  setMaxCCDSubSteps(steps: number): void;
  getMaxCCDSubSteps(): number;
  setVelocitySubSteps(steps: number): void;
  setHasPenetrationResolution(v: boolean): void;
  setHasRestitution(v: boolean): void;
  setHasFriction(v: boolean): void;
  setHasKrb(v: boolean): void;
  setSpeculativeMargin(v: number): void;
  getSpeculativeMargin(): number;
  snapshotView(): Uint8Array;
  snapshotInput(size: number): Uint8Array;
  restoreSnapshotInput(): boolean;
  clear(): void;
  step(): void;
  delete(): void;
}

export interface WasmModule {
  World: { new (): CppWorld };
  Vec3?: { new (x: number, y: number, z: number): Vec3Like };
  Quat?: { new (x: number, y: number, z: number, w: number): QuatLike };
  HEAP8?: Int8Array;
  HEAPU8?: Uint8Array;
  wasmMemory?: WebAssembly.Memory;
  buffer?: ArrayBuffer;
}
