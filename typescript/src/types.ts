import type { BuoyancyOptions } from "./Buoyancy.js";
import type { AerodynamicsOptions } from "./Aerodynamics.js";

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface QuatLike {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface BodyOptions {
  id?: number;
  type?: number;
  x?: number;
  y?: number;
  z?: number;
  qx?: number;
  qy?: number;
  qz?: number;
  qw?: number;
  vx?: number;
  vy?: number;
  vz?: number;
  wx?: number;
  wy?: number;
  wz?: number;
  mass?: number;
  gscale?: number;
  buoyancy?: boolean | BuoyancyOptions;
  aerodynamics?: boolean | AerodynamicsOptions;
  linearDamping?: number;
  angularDamping?: number;
  /** Sweep this body's fixtures for physical collisions during each substep. */
  ccd?: boolean;
  /** Start outside the simulation and spatial queries when false. Defaults to true. */
  enabled?: boolean;
  canSleep?: boolean;
  isSleeping?: boolean;
  sleepTimeRequired?: number;
  wantsEvents?: boolean;
  color?: string;

  // Optional initial single-fixture fields (mirrors Gearbox2D ergonomics)
  shape?: number;
  fixtureId?: number;
  categoryBits?: number;
  maskBits?: number;
  localX?: number;
  localY?: number;
  localZ?: number;
  localQx?: number;
  localQy?: number;
  localQz?: number;
  localQw?: number;
  radius?: number;
  hx?: number;
  hy?: number;
  hz?: number;
  width?: number;
  height?: number;
  depth?: number;
  halfHeight?: number;
  nx?: number;
  ny?: number;
  nz?: number;
  restitution?: number;
  sFriction?: number;
  kFriction?: number;
  density?: number;
  isSensor?: boolean;
  sensorContacts?: boolean;
  shapeHandle?: number;
  fixtures?: FixtureOptions[];
}

export interface FixtureOptions {
  id?: number;
  shape: number;
  categoryBits?: number;
  maskBits?: number;
  localX?: number;
  localY?: number;
  localZ?: number;
  localQx?: number;
  localQy?: number;
  localQz?: number;
  localQw?: number;
  radius?: number;
  hx?: number;
  hy?: number;
  hz?: number;
  width?: number;
  height?: number;
  depth?: number;
  halfHeight?: number;
  nx?: number;
  ny?: number;
  nz?: number;
  restitution?: number;
  sFriction?: number;
  kFriction?: number;
  density?: number;
  isSensor?: boolean;
  wantsEvents?: boolean;
  sensorContacts?: boolean;
  shapeHandle?: number;
}

export interface JointOptions {
  id?: number;
  anchorA?: Vec3Like;
  anchorB?: Vec3Like;
  worldAnchor?: Vec3Like;
  axisA?: Vec3Like;
  axisB?: Vec3Like;
  worldAxis?: Vec3Like;
  length?: number;
  frequencyHz?: number;
  dampingRatio?: number;
  ratio?: number;
  enableLimit?: boolean;
  lowerAngle?: number;
  upperAngle?: number;
  lowerTranslation?: number;
  upperTranslation?: number;
  enableMotor?: boolean;
  motorSpeed?: number;
  maxMotorTorque?: number;
  maxMotorForce?: number;
}

export interface QueryOptions {
  mask?: number;
  skipSensors?: boolean;
}

/** A convex shape swept through the world's current (stationary) geometry. */
export interface ShapeCastQuery extends Pick<
  FixtureOptions,
  | "shape"
  | "radius"
  | "halfHeight"
  | "hx"
  | "hy"
  | "hz"
  | "width"
  | "height"
  | "depth"
  | "shapeHandle"
> {
  position: Vec3Like;
  rotation?: QuatLike;
  translation: Vec3Like;
  /** World angular velocity times duration, matching the engine's quaternion integrator. */
  angularDelta?: Vec3Like;
  maxFraction?: number;
  exclude?: { internalId: number } | null;
}

export interface ShapeCastHit<B = unknown, F = unknown> {
  body: B;
  fixture: F;
  bodyId: number;
  fixtureId: number;
  fraction: number;
  point: Vec3Like;
  /** Points away from the hit fixture. Initial overlap normals may be arbitrary. */
  normal: Vec3Like;
}

export interface RaycastOptions extends QueryOptions {
  exclude?: { internalId: number } | null;
  uniqueBodies?: boolean;
}

export interface RaycastHit<B = unknown, F = unknown> {
  body: B;
  fixture: F;
  fraction: number;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
}

export interface DiagnosticContactPoint {
  bodyIdA: number;
  bodyIdB: number;
  fixtureIdA: number;
  fixtureIdB: number;
  contactKey: number;
  point: Vec3Like;
  normal: Vec3Like;
  tangent1: Vec3Like;
  tangent2: Vec3Like;
  depth: number;
  normalImpulse: number;
  tangentImpulse1: number;
  tangentImpulse2: number;
}

export interface DiagnosticIslandEntry {
  bodyId: number;
  internalId: number;
  islandIndex: number;
  isSleeping: boolean;
  islandBodyCount: number;
}

export interface DiagnosticBvhNode {
  nodeIndex: number;
  depth: number;
  height: number;
  isLeaf: boolean;
  bodyId: number | null;
  fixtureId: number | null;
  min: Vec3Like;
  max: Vec3Like;
}

export interface DiagnosticInertiaAxes {
  bodyId: number;
  internalId: number;
  center: Vec3Like;
  mass: number;
  axisX: Vec3Like;
  axisY: Vec3Like;
  axisZ: Vec3Like;
  moments: [number, number, number];
}

export interface DiagnosticAeroVector {
  bodyId: number;
  kind: "autoDrag" | "dragPanel" | "liftingSurface";
  worldPos: Vec3Like;
  liftForce: Vec3Like;
  dragForce: Vec3Like;
  relVelocity: Vec3Like;
  alpha: number;
  cl: number;
  cd: number;
  area: number;
}

export interface DiagnosticBuoyancyEntry {
  bodyId: number;
  volume: number;
  fraction: number;
  cob: Vec3Like;
  buoyantForce: Vec3Like;
  rightingTorque: Vec3Like;
  dragForce: Vec3Like;
}
