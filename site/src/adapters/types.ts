import type { EngineCapability } from "../scenarios/types.js";

export type EngineId = "gearbox3d" | "rapier3d" | "jolt" | "cannon-es";

export type CombineRule = "average" | "min" | "multiply" | "max";

export type AdapterCapabilityStatus = "supported" | "partial" | "unsupported";

export interface CapabilityReport {
  status: AdapterCapabilityStatus;
  notes: string;
}

export interface EngineTranslationSpec {
  materialMixing: string;
  massAndInertia: string;
  sleeping: string;
  joints: string;
  queries: string;
  determinism: string;
}

export interface DisclosedEngineSettings {
  engineId: EngineId;
  engineVersion: string;
  actualMode: "st" | "mt";
  threads: number;
  dt: number;
  gravity: [number, number, number];
  velocityIterations: number | null;
  positionIterations: number | null;
  substeps: number;
  allowSleeping: boolean;
  linearDamping: number;
  angularDamping: number;
  restitutionVelocityThreshold: number | null;
  frictionCombineRule: string;
  restitutionCombineRule: string;
  hasKrb: boolean;
  collisionMarginOrSlop: string;
  timingBoundary: string;
  differencesFromRequested: string[];
}

export interface AdapterInitResult {
  actualMode: "st" | "mt";
  crossOriginIsolated: boolean;
  workerAvailable?: boolean;
  threads?: number;
  startupMs?: number;
  fallbackReason?: string;
}

export class UnsupportedCapabilityError extends Error {
  readonly adapterId: string;
  readonly capability: EngineCapability;
  readonly reason: string;

  constructor(
    adapterId: string,
    capability: EngineCapability,
    reason: string,
  ) {
    super(
      `Adapter "${adapterId}" does not support "${capability}": ${reason}`,
    );
    this.name = "UnsupportedCapabilityError";
    this.adapterId = adapterId;
    this.capability = capability;
    this.reason = reason;
  }
}

export interface AdapterWorldConfig {
  gravity?: [number, number, number];
  dt?: number;
  velocityIterations?: number;
  positionIterations?: number;
  velocitySubSteps?: number;
  substeps?: number;
  hasKrb?: boolean;
  allowSleeping?: boolean;
  linearDamping?: number;
  angularDamping?: number;
  restitutionVelocityThreshold?: number;
  frictionCombineRule?: CombineRule;
  restitutionCombineRule?: CombineRule;
  useEngineDefaults?: boolean;
}

export interface AdapterBodyConfig {
  id: number;
  type: "dynamic" | "fixed" | "kinematic";
  shape:
    | "box"
    | "sphere"
    | "plane"
    | "capsule"
    | "cylinder"
    | "convex-hull"
    | "triangle-mesh"
    | "heightfield";
  position?: [number, number, number];
  quaternion?: [number, number, number, number];
  linearVelocity?: [number, number, number];
  angularVelocity?: [number, number, number];
  size?: [number, number, number];
  radius?: number;
  halfHeight?: number;
  normal?: [number, number, number];
  vertices?: number[] | Float32Array;
  indices?: number[] | Int32Array;
  rows?: number;
  cols?: number;
  cellSizeX?: number;
  cellSizeZ?: number;
  heights?: number[] | Float32Array;
  density?: number;
  mass?: number;
  restitution?: number;
  friction?: number;
  sFriction?: number;
  kFriction?: number;
  linearDamping?: number;
  angularDamping?: number;
  gravityScale?: number;
  restitutionCombineRule?: CombineRule;
  frictionCombineRule?: CombineRule;
  canSleep?: boolean;
  isSensor?: boolean;
  buoyancy?: boolean | { linearDrag?: number; angularDrag?: number };
  aerodynamics?: boolean | { cd?: number; referenceArea?: number };
}

export interface AdapterJointConfig {
  id?: number;
  type: "hinge" | "ball-socket" | "distance" | "spring" | "slider" | "gear";
  bodyAId?: number;
  bodyBId?: number;
  joint1Id?: number;
  joint2Id?: number;
  anchorA?: [number, number, number];
  anchorB?: [number, number, number];
  worldAnchor?: [number, number, number];
  axisA?: [number, number, number];
  axisB?: [number, number, number];
  worldAxis?: [number, number, number];
  length?: number;
  frequencyHz?: number;
  dampingRatio?: number;
  stiffness?: number;
  damping?: number;
  collideConnected?: boolean;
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

export interface AdapterWaterConfig {
  surfaceY: number;
  normal?: [number, number, number];
  density?: number;
  drag?: boolean;
  velocity?: [number, number, number];
}

export interface AdapterAirConfig {
  density?: number;
  velocity?: [number, number, number];
}

export interface AdapterBodyPose {
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
}

export interface AdapterBodyVelocity {
  vx: number;
  vy: number;
  vz: number;
  wx: number;
  wy: number;
  wz: number;
}

export interface AdapterBodyMassProperties {
  mass: number;
  inertiaDiag: [number, number, number];
}

export interface AdapterRaycastHit {
  bodyId: number | undefined;
  fraction: number;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
}

export interface AdapterWorld {
  createBody(config: AdapterBodyConfig): number;
  removeBody(id: number): void;
  createJoint(config: AdapterJointConfig): number;
  setWater(config: AdapterWaterConfig): void;
  setAir(config: AdapterAirConfig): void;
  setGravity(x: number, y: number, z: number): void;
  step(): void;
  getBodyPose(id: number): AdapterBodyPose | null;
  getBodyVelocity(id: number): AdapterBodyVelocity | null;
  getBodyCount(): number;
  getActiveBodyCount(): number;
  getSleepingBodyCount(): number;
  getBodyMassProperties(id: number): AdapterBodyMassProperties | null;
  raycast(
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
  ): AdapterRaycastHit | null;
  queryAABB(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
  ): number[];
  queryRadius(x: number, y: number, z: number, radius: number): number[];
  queryRadiusBatch(
    queries: Array<{ x: number; y: number; z: number; radius: number }>,
  ): number[][];
  getEffectiveSettings(): DisclosedEngineSettings;
  getMemoryUsage(): number;
  destroy(): void;
}

export interface CapabilityCheckResult {
  ok: boolean;
  unsupported: Array<{ capability: EngineCapability; reason: string }>;
}

export interface PhysicsEngineAdapter {
  readonly id: EngineId | string;
  readonly name: string;
  readonly version: string;
  readonly license: string;
  readonly packageName: string;
  readonly supportsMultithreading: boolean;
  readonly capabilities: Record<EngineCapability, CapabilityReport>;
  readonly translation: EngineTranslationSpec;

  init(opts?: { mode?: "auto" | "st" | "mt" }): Promise<AdapterInitResult>;
  supports(required: EngineCapability[]): CapabilityCheckResult;
  createWorld(config?: AdapterWorldConfig): AdapterWorld;
  getMemoryBytes?(): number;
  dispose(): void;
}
