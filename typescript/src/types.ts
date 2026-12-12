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
