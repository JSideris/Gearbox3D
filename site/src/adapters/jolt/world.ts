import type JoltTypes from "jolt-physics/wasm-compat";
import type { EngineCapability } from "../../scenarios/types.js";
import {
  UnsupportedCapabilityError,
  type AdapterAirConfig,
  type AdapterBodyConfig,
  type AdapterBodyMassProperties,
  type AdapterBodyPose,
  type AdapterBodyVelocity,
  type AdapterJointConfig,
  type AdapterRaycastHit,
  type AdapterWaterConfig,
  type AdapterWorld,
  type AdapterWorldConfig,
  type CapabilityReport,
  type DisclosedEngineSettings,
} from "../types.js";
import {
  LAYER_MOVING,
  LAYER_NON_MOVING,
  createJoltBody,
  removeJoltBody,
  type JoltBodyContext,
} from "./bodies.js";
import {
  createJoltJoint,
  type HingeConstraintInfo,
  type JoltJointContext,
} from "./joints.js";
import { JoltSpatialQueries } from "./queries.js";

export type JoltModule = typeof JoltTypes;
export { LAYER_NON_MOVING, LAYER_MOVING };

export interface CreateJoltWorldOptions {
  Jolt: JoltModule;
  engineVersion: string;
  capabilities: Record<EngineCapability, CapabilityReport>;
  activeWorlds: Set<JoltWasmAdapterWorld>;
  config: AdapterWorldConfig;
}

export class JoltWasmAdapterWorld implements AdapterWorld {
  private readonly adapterId = "jolt";
  private readonly Jolt: JoltModule;
  private readonly joltInterface: JoltTypes.JoltInterface;
  private readonly physicsSystem: JoltTypes.PhysicsSystem;
  private readonly bodyInterface: JoltTypes.BodyInterface;
  private readonly capabilities: Record<EngineCapability, CapabilityReport>;
  private readonly activeWorlds: Set<JoltWasmAdapterWorld>;
  private readonly dt: number;
  private readonly substeps: number;
  private readonly defaultAllowSleeping: boolean;
  private readonly defaultLinearDamping: number;
  private readonly defaultAngularDamping: number;
  private readonly disclosed: DisclosedEngineSettings;

  private readonly bodyIdsByStableId = new Map<number, JoltTypes.BodyID>();
  private readonly stableIdByRawBodyId = new Map<number, number>();
  private readonly dynamicBodyIds = new Set<number>();
  private readonly constraintsByJointId = new Map<number, JoltTypes.Constraint>();
  private readonly hingeInfoByJointId = new Map<number, HingeConstraintInfo>();
  private readonly ownedConstraints: JoltTypes.Constraint[] = [];
  private readonly queries: JoltSpatialQueries;

  private nextJointId = 1;
  private destroyed = false;

  constructor(
    Jolt: JoltModule,
    joltInterface: JoltTypes.JoltInterface,
    capabilities: Record<EngineCapability, CapabilityReport>,
    activeWorlds: Set<JoltWasmAdapterWorld>,
    disclosed: DisclosedEngineSettings,
  ) {
    this.Jolt = Jolt;
    this.joltInterface = joltInterface;
    this.physicsSystem = joltInterface.GetPhysicsSystem();
    this.bodyInterface = this.physicsSystem.GetBodyInterface();
    this.capabilities = capabilities;
    this.activeWorlds = activeWorlds;
    this.disclosed = disclosed;
    this.dt = disclosed.dt;
    this.substeps = disclosed.substeps;
    this.defaultAllowSleeping = disclosed.allowSleeping;
    this.defaultLinearDamping = disclosed.linearDamping;
    this.defaultAngularDamping = disclosed.angularDamping;

    this.queries = new JoltSpatialQueries(
      Jolt,
      this.physicsSystem,
      this.stableIdByRawBodyId,
    );
  }

  private assertAlive(): void {
    if (this.destroyed) {
      throw new Error(`AdapterWorld (${this.adapterId}) has been destroyed.`);
    }
  }

  private addDifferenceOnce(note: string): void {
    if (!this.disclosed.differencesFromRequested.includes(note)) {
      this.disclosed.differencesFromRequested.push(note);
    }
  }

  private getBodyContext(): JoltBodyContext {
    return {
      Jolt: this.Jolt,
      bodyInterface: this.bodyInterface,
      defaultAllowSleeping: this.defaultAllowSleeping,
      defaultLinearDamping: this.defaultLinearDamping,
      defaultAngularDamping: this.defaultAngularDamping,
      bodyIdsByStableId: this.bodyIdsByStableId,
      stableIdByRawBodyId: this.stableIdByRawBodyId,
      dynamicBodyIds: this.dynamicBodyIds,
      addDifferenceOnce: (note: string) => this.addDifferenceOnce(note),
    };
  }

  private getJointContext(): JoltJointContext {
    return {
      Jolt: this.Jolt,
      physicsSystem: this.physicsSystem,
      bodyIdsByStableId: this.bodyIdsByStableId,
      constraintsByJointId: this.constraintsByJointId,
      hingeInfoByJointId: this.hingeInfoByJointId,
      ownedConstraints: this.ownedConstraints,
    };
  }

  createBody(config: AdapterBodyConfig): number {
    this.assertAlive();
    if (config.buoyancy) {
      throw new UnsupportedCapabilityError(
        this.adapterId,
        "buoyancy",
        this.capabilities.buoyancy.notes,
      );
    }
    if (config.aerodynamics) {
      throw new UnsupportedCapabilityError(
        this.adapterId,
        "aerodynamics",
        this.capabilities.aerodynamics.notes,
      );
    }
    return createJoltBody(this.getBodyContext(), config);
  }

  removeBody(id: number): void {
    this.assertAlive();
    removeJoltBody(this.getBodyContext(), id);
  }

  createJoint(config: AdapterJointConfig): number {
    this.assertAlive();
    const jointId = config.id ?? this.nextJointId++;
    return createJoltJoint(this.getJointContext(), jointId, config);
  }

  setWater(_config: AdapterWaterConfig): void {
    this.assertAlive();
    throw new UnsupportedCapabilityError(
      this.adapterId,
      "buoyancy",
      this.capabilities.buoyancy.notes,
    );
  }

  setAir(_config: AdapterAirConfig): void {
    this.assertAlive();
    throw new UnsupportedCapabilityError(
      this.adapterId,
      "aerodynamics",
      this.capabilities.aerodynamics.notes,
    );
  }

  setGravity(x: number, y: number, z: number): void {
    this.assertAlive();
    const g = new this.Jolt.Vec3(x, y, z);
    this.physicsSystem.SetGravity(g);
    this.Jolt.destroy(g);
    this.disclosed.gravity = [x, y, z];
  }

  step(): void {
    this.assertAlive();
    this.joltInterface.Step(this.dt, this.substeps);
  }

  getBodyPose(id: number): AdapterBodyPose | null {
    this.assertAlive();
    const bid = this.bodyIdsByStableId.get(id);
    if (!bid) return null;
    const body = this.physicsSystem.GetBodyLockInterfaceNoLock().TryGetBody(bid);
    if (!body) return null;
    const p = body.GetPosition();
    const r = body.GetRotation();
    return {
      x: p.GetX(),
      y: p.GetY(),
      z: p.GetZ(),
      qx: r.GetX(),
      qy: r.GetY(),
      qz: r.GetZ(),
      qw: r.GetW(),
    };
  }

  getBodyVelocity(id: number): AdapterBodyVelocity | null {
    this.assertAlive();
    const bid = this.bodyIdsByStableId.get(id);
    if (!bid) return null;
    const body = this.physicsSystem.GetBodyLockInterfaceNoLock().TryGetBody(bid);
    if (!body) return null;
    const v = body.GetLinearVelocity();
    const w = body.GetAngularVelocity();
    return {
      vx: v.GetX(),
      vy: v.GetY(),
      vz: v.GetZ(),
      wx: w.GetX(),
      wy: w.GetY(),
      wz: w.GetZ(),
    };
  }

  getBodyCount(): number {
    this.assertAlive();
    return this.bodyIdsByStableId.size;
  }

  getActiveBodyCount(): number {
    this.assertAlive();
    let active = 0;
    for (const id of this.dynamicBodyIds) {
      const bid = this.bodyIdsByStableId.get(id);
      if (bid && this.bodyInterface.IsActive(bid)) active++;
    }
    return active;
  }

  getSleepingBodyCount(): number {
    this.assertAlive();
    let sleeping = 0;
    for (const id of this.dynamicBodyIds) {
      const bid = this.bodyIdsByStableId.get(id);
      if (bid && !this.bodyInterface.IsActive(bid)) sleeping++;
    }
    return sleeping;
  }

  getBodyMassProperties(id: number): AdapterBodyMassProperties | null {
    this.assertAlive();
    const bid = this.bodyIdsByStableId.get(id);
    if (!bid) return null;
    const body = this.physicsSystem.GetBodyLockInterfaceNoLock().TryGetBody(bid);
    if (!body) return null;
    if (!body.IsDynamic()) {
      return { mass: 0, inertiaDiag: [0, 0, 0] };
    }
    const mp = body.GetMotionProperties();
    const invM = mp.GetInverseMass();
    const invI = mp.GetInverseInertiaDiagonal();
    const p0 = invI.GetX() > 1e-8 ? 1 / invI.GetX() : 0;
    const p1 = invI.GetY() > 1e-8 ? 1 / invI.GetY() : 0;
    const p2 = invI.GetZ() > 1e-8 ? 1 / invI.GetZ() : 0;
    // Rotate Jolt's principal inertia diagonal back to body-local (X, Y, Z) axes via GetInertiaRotation()
    const iq = mp.GetInertiaRotation();
    const qx = iq.GetX();
    const qy = iq.GetY();
    const qz = iq.GetZ();
    const qw = iq.GetW();
    const r00 = 1 - 2 * (qy * qy + qz * qz);
    const r01 = 2 * (qx * qy - qz * qw);
    const r02 = 2 * (qx * qz + qy * qw);
    const r10 = 2 * (qx * qy + qz * qw);
    const r11 = 1 - 2 * (qx * qx + qz * qz);
    const r12 = 2 * (qy * qz - qx * qw);
    const r20 = 2 * (qx * qz - qy * qw);
    const r21 = 2 * (qy * qz + qx * qw);
    const r22 = 1 - 2 * (qx * qx + qy * qy);
    return {
      mass: invM > 1e-8 ? 1 / invM : 0,
      inertiaDiag: [
        r00 * r00 * p0 + r01 * r01 * p1 + r02 * r02 * p2,
        r10 * r10 * p0 + r11 * r11 * p1 + r12 * r12 * p2,
        r20 * r20 * p0 + r21 * r21 * p1 + r22 * r22 * p2,
      ],
    };
  }

  raycast(
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
  ): AdapterRaycastHit | null {
    this.assertAlive();
    return this.queries.raycast(x1, y1, z1, x2, y2, z2);
  }

  queryAABB(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
  ): number[] {
    this.assertAlive();
    return this.queries.queryAABB(minX, minY, minZ, maxX, maxY, maxZ);
  }

  queryRadius(x: number, y: number, z: number, radius: number): number[] {
    this.assertAlive();
    return this.queries.queryRadius(x, y, z, radius);
  }

  queryRadiusBatch(
    _queries: Array<{ x: number; y: number; z: number; radius: number }>,
  ): number[][] {
    this.assertAlive();
    throw new UnsupportedCapabilityError(
      this.adapterId,
      "batch-queries",
      this.capabilities["batch-queries"].notes,
    );
  }

  getEffectiveSettings(): DisclosedEngineSettings {
    this.assertAlive();
    return {
      ...this.disclosed,
      gravity: [...this.disclosed.gravity] as [number, number, number],
      differencesFromRequested: [...this.disclosed.differencesFromRequested],
    };
  }

  getMemoryUsage(): number {
    this.assertAlive();
    return this.Jolt.HEAPU8?.byteLength ?? 0;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    const J = this.Jolt;

    for (const c of this.ownedConstraints) {
      this.physicsSystem.RemoveConstraint(c);
    }
    this.ownedConstraints.length = 0;
    this.constraintsByJointId.clear();
    this.hingeInfoByJointId.clear();

    for (const bid of this.bodyIdsByStableId.values()) {
      this.bodyInterface.RemoveBody(bid);
      this.bodyInterface.DestroyBody(bid);
      J.destroy(bid);
    }
    this.bodyIdsByStableId.clear();
    this.stableIdByRawBodyId.clear();
    this.dynamicBodyIds.clear();

    this.queries.destroy();

    J.destroy(this.joltInterface);
    this.activeWorlds.delete(this);
  }
}

export function createJoltWorld(
  opts: CreateJoltWorldOptions,
): JoltWasmAdapterWorld {
  const { Jolt: J, engineVersion, capabilities, activeWorlds, config } = opts;

  const settings = new J.JoltSettings();
  settings.mMaxBodies = 4096;
  settings.mMaxBodyPairs = 65536;
  settings.mMaxContactConstraints = 16384;

  const objectFilter = new J.ObjectLayerPairFilterTable(2);
  objectFilter.EnableCollision(LAYER_NON_MOVING, LAYER_MOVING);
  objectFilter.EnableCollision(LAYER_MOVING, LAYER_MOVING);

  const bpNonMoving = new J.BroadPhaseLayer(LAYER_NON_MOVING);
  const bpMoving = new J.BroadPhaseLayer(LAYER_MOVING);
  const bpInterface = new J.BroadPhaseLayerInterfaceTable(2, 2);
  bpInterface.MapObjectToBroadPhaseLayer(LAYER_NON_MOVING, bpNonMoving);
  bpInterface.MapObjectToBroadPhaseLayer(LAYER_MOVING, bpMoving);
  J.destroy(bpNonMoving);
  J.destroy(bpMoving);

  settings.mObjectLayerPairFilter = objectFilter;
  settings.mBroadPhaseLayerInterface = bpInterface;
  settings.mObjectVsBroadPhaseLayerFilter =
    new J.ObjectVsBroadPhaseLayerFilterTable(bpInterface, 2, objectFilter, 2);

  const joltInterface = new J.JoltInterface(settings);
  J.destroy(settings);

  const ps = joltInterface.GetPhysicsSystem();
  const g: [number, number, number] = config.gravity ?? [0, -9.81, 0];
  const gVec = new J.Vec3(g[0], g[1], g[2]);
  ps.SetGravity(gVec);
  J.destroy(gVec);

  const dt = config.dt ?? 1 / 60;
  const useDefaults = Boolean(config.useEngineDefaults);
  const physSettings = ps.GetPhysicsSettings();

  let velocityIterations = physSettings.mNumVelocitySteps;
  let positionIterations = physSettings.mNumPositionSteps;
  let substeps = 1;
  let allowSleeping = physSettings.mAllowSleeping;
  let linearDamping = 0.05;
  let angularDamping = 0.05;
  let restitutionThreshold = physSettings.mMinVelocityForRestitution;
  const differences: string[] = [];

  if (!useDefaults) {
    if (config.velocityIterations !== undefined) {
      velocityIterations = Math.max(1, Math.trunc(config.velocityIterations));
      physSettings.mNumVelocitySteps = velocityIterations;
    }
    if (config.positionIterations !== undefined) {
      positionIterations = Math.max(1, Math.trunc(config.positionIterations));
      physSettings.mNumPositionSteps = positionIterations;
    }
    const reqSubsteps = config.substeps ?? config.velocitySubSteps;
    if (reqSubsteps !== undefined) {
      substeps = Math.max(1, Math.trunc(reqSubsteps));
    }
    if (config.allowSleeping !== undefined) {
      allowSleeping = config.allowSleeping;
      physSettings.mAllowSleeping = allowSleeping;
    }
    if (config.linearDamping !== undefined) {
      linearDamping = config.linearDamping;
    }
    if (config.angularDamping !== undefined) {
      angularDamping = config.angularDamping;
    }
    if (config.restitutionVelocityThreshold !== undefined) {
      restitutionThreshold = config.restitutionVelocityThreshold;
      physSettings.mMinVelocityForRestitution = restitutionThreshold;
    }
    if (
      config.frictionCombineRule &&
      config.frictionCombineRule !== "multiply"
    ) {
      differences.push(
        `Jolt combines friction via sqrt(f1 * f2) rather than requested "${config.frictionCombineRule}".`,
      );
    }
    if (
      config.restitutionCombineRule &&
      config.restitutionCombineRule !== "max"
    ) {
      differences.push(
        `Jolt combines restitution via max(e1, e2) rather than requested "${config.restitutionCombineRule}".`,
      );
    }
    ps.SetPhysicsSettings(physSettings);
  }

  const slop = physSettings.mPenetrationSlop;
  const specDist = physSettings.mSpeculativeContactDistance;

  const disclosed: DisclosedEngineSettings = {
    engineId: "jolt",
    engineVersion,
    actualMode: "st",
    threads: 1,
    dt,
    gravity: [g[0], g[1], g[2]],
    velocityIterations,
    positionIterations,
    substeps,
    allowSleeping,
    linearDamping,
    angularDamping,
    restitutionVelocityThreshold: restitutionThreshold,
    frictionCombineRule: "geometric-mean (sqrt(f1 * f2))",
    restitutionCombineRule: "max(e1, e2)",
    hasKrb: false,
    collisionMarginOrSlop: `mPenetrationSlop=${slop.toFixed(3)}m, mSpeculativeContactDistance=${specDist.toFixed(3)}m, boxConvexRadius<=0.05m`,
    timingBoundary: `AdapterWorld.step() -> JoltInterface.Step(dt, ${substeps}) (zero render)`,
    differencesFromRequested: differences,
  };

  return new JoltWasmAdapterWorld(
    J,
    joltInterface,
    capabilities,
    activeWorlds,
    disclosed,
  );
}
