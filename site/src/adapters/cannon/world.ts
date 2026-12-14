import type * as CANNON_NS from "cannon-es";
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
  type CombineRule,
  type DisclosedEngineSettings,
} from "../types.js";
import {
  createCannonBody,
  removeCannonBody,
  type BodyGeomMeta,
  type CannonBodyContext,
  type CannonMaterialEntry,
} from "./bodies.js";
import { createCannonJoint, type CannonJointContext } from "./joints.js";
import { CannonSpatialQueries } from "./queries.js";

export type CannonModule = typeof CANNON_NS;

export interface CreateCannonWorldOptions {
  CANNON: CannonModule;
  engineVersion: string;
  capabilities: Record<EngineCapability, CapabilityReport>;
  activeWorlds: Set<CannonEsAdapterWorld>;
  config: AdapterWorldConfig;
}

export class CannonEsAdapterWorld implements AdapterWorld {
  private readonly adapterId = "cannon-es";
  private readonly CANNON: CannonModule;
  private readonly world: CANNON_NS.World;
  private readonly capabilities: Record<EngineCapability, CapabilityReport>;
  private readonly activeWorlds: Set<CannonEsAdapterWorld>;
  private readonly bodiesByStableId = new Map<number, CANNON_NS.Body>();
  private readonly stableIdByCannonId = new Map<number, number>();
  private readonly geomMetaByStableId = new Map<number, BodyGeomMeta>();
  private readonly dynamicBodyIds = new Set<number>();
  private readonly springs: CANNON_NS.Spring[] = [];
  private readonly materialCache = new Map<string, CannonMaterialEntry>();
  private readonly disclosed: DisclosedEngineSettings;
  private readonly dt: number;
  private readonly outerSubsteps: number;
  private readonly defaultAllowSleeping: boolean;
  private readonly defaultLinearDamping: number;
  private readonly defaultAngularDamping: number;
  private readonly frictionCombineRule: CombineRule;
  private readonly restitutionCombineRule: CombineRule;
  private readonly useEngineDefaults: boolean;
  private readonly queries: CannonSpatialQueries;
  private nextJointId = 1;
  private destroyed = false;

  constructor(
    CANNON: CannonModule,
    world: CANNON_NS.World,
    capabilities: Record<EngineCapability, CapabilityReport>,
    activeWorlds: Set<CannonEsAdapterWorld>,
    disclosed: DisclosedEngineSettings,
    opts: {
      dt: number;
      outerSubsteps: number;
      defaultAllowSleeping: boolean;
      defaultLinearDamping: number;
      defaultAngularDamping: number;
      frictionCombineRule: CombineRule;
      restitutionCombineRule: CombineRule;
      useEngineDefaults: boolean;
    },
  ) {
    this.CANNON = CANNON;
    this.world = world;
    this.capabilities = capabilities;
    this.activeWorlds = activeWorlds;
    this.disclosed = disclosed;
    this.dt = opts.dt;
    this.outerSubsteps = opts.outerSubsteps;
    this.defaultAllowSleeping = opts.defaultAllowSleeping;
    this.defaultLinearDamping = opts.defaultLinearDamping;
    this.defaultAngularDamping = opts.defaultAngularDamping;
    this.frictionCombineRule = opts.frictionCombineRule;
    this.restitutionCombineRule = opts.restitutionCombineRule;
    this.useEngineDefaults = opts.useEngineDefaults;
    this.queries = new CannonSpatialQueries(
      CANNON,
      world,
      this.bodiesByStableId,
      this.stableIdByCannonId,
      this.geomMetaByStableId,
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

  private getBodyContext(): CannonBodyContext {
    return {
      CANNON: this.CANNON,
      world: this.world,
      defaultAllowSleeping: this.defaultAllowSleeping,
      defaultLinearDamping: this.defaultLinearDamping,
      defaultAngularDamping: this.defaultAngularDamping,
      frictionCombineRule: this.frictionCombineRule,
      restitutionCombineRule: this.restitutionCombineRule,
      useEngineDefaults: this.useEngineDefaults,
      bodiesByStableId: this.bodiesByStableId,
      stableIdByCannonId: this.stableIdByCannonId,
      geomMetaByStableId: this.geomMetaByStableId,
      dynamicBodyIds: this.dynamicBodyIds,
      materialCache: this.materialCache,
      addDifferenceOnce: (note: string) => this.addDifferenceOnce(note),
    };
  }

  private getJointContext(): CannonJointContext {
    return {
      CANNON: this.CANNON,
      world: this.world,
      bodiesByStableId: this.bodiesByStableId,
      springs: this.springs,
      addDifferenceOnce: (note: string) => this.addDifferenceOnce(note),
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
    return createCannonBody(this.getBodyContext(), config);
  }

  removeBody(id: number): void {
    this.assertAlive();
    removeCannonBody(this.getBodyContext(), id);
  }

  createJoint(config: AdapterJointConfig): number {
    this.assertAlive();
    if (config.type === "slider") {
      throw new UnsupportedCapabilityError(
        this.adapterId,
        "joints-slider",
        this.capabilities["joints-slider"].notes,
      );
    }
    if (config.type === "gear") {
      throw new UnsupportedCapabilityError(
        this.adapterId,
        "joints-gear",
        this.capabilities["joints-gear"].notes,
      );
    }
    createCannonJoint(this.getJointContext(), config);
    return config.id ?? this.nextJointId++;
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
    this.world.gravity.set(x, y, z);
    this.disclosed.gravity = [x, y, z];
  }

  step(): void {
    this.assertAlive();
    const subDt = this.dt / this.outerSubsteps;
    for (let s = 0; s < this.outerSubsteps; s++) {
      for (let i = 0; i < this.springs.length; i++) {
        this.springs[i].applyForce();
      }
      this.world.step(subDt);
    }
  }

  getBodyPose(id: number): AdapterBodyPose | null {
    this.assertAlive();
    const b = this.bodiesByStableId.get(id);
    if (!b) return null;
    return {
      x: b.position.x,
      y: b.position.y,
      z: b.position.z,
      qx: b.quaternion.x,
      qy: b.quaternion.y,
      qz: b.quaternion.z,
      qw: b.quaternion.w,
    };
  }

  getBodyVelocity(id: number): AdapterBodyVelocity | null {
    this.assertAlive();
    const b = this.bodiesByStableId.get(id);
    if (!b) return null;
    return {
      vx: b.velocity.x,
      vy: b.velocity.y,
      vz: b.velocity.z,
      wx: b.angularVelocity.x,
      wy: b.angularVelocity.y,
      wz: b.angularVelocity.z,
    };
  }

  getBodyCount(): number {
    this.assertAlive();
    return this.bodiesByStableId.size;
  }

  getActiveBodyCount(): number {
    this.assertAlive();
    let active = 0;
    for (const id of this.dynamicBodyIds) {
      const b = this.bodiesByStableId.get(id);
      if (b && b.sleepState !== this.CANNON.Body.SLEEPING) active++;
    }
    return active;
  }

  getSleepingBodyCount(): number {
    this.assertAlive();
    let sleeping = 0;
    for (const id of this.dynamicBodyIds) {
      const b = this.bodiesByStableId.get(id);
      if (b && b.sleepState === this.CANNON.Body.SLEEPING) sleeping++;
    }
    return sleeping;
  }

  getBodyMassProperties(id: number): AdapterBodyMassProperties | null {
    this.assertAlive();
    const b = this.bodiesByStableId.get(id);
    if (!b) return null;
    if (b.type !== this.CANNON.Body.DYNAMIC) {
      return { mass: 0, inertiaDiag: [0, 0, 0] };
    }
    return {
      mass: b.mass,
      inertiaDiag: [b.inertia.x, b.inertia.y, b.inertia.z],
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
    // Deterministic pure-JS object footprint estimate (no WASM linear memory)
    return (
      this.world.bodies.length * 768 +
      this.world.constraints.length * 384 +
      this.springs.length * 192 +
      this.materialCache.size * 128
    );
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const c of [...this.world.constraints]) {
      this.world.removeConstraint(c);
    }
    for (const b of [...this.world.bodies]) {
      this.world.removeBody(b);
    }
    this.springs.length = 0;
    this.bodiesByStableId.clear();
    this.stableIdByCannonId.clear();
    this.geomMetaByStableId.clear();
    this.dynamicBodyIds.clear();
    this.materialCache.clear();
    this.activeWorlds.delete(this);
  }
}

export function createCannonWorld(
  opts: CreateCannonWorldOptions,
): CannonEsAdapterWorld {
  const { CANNON: C, engineVersion, capabilities, activeWorlds, config } = opts;
  const g: [number, number, number] = config.gravity ?? [0, -9.81, 0];
  const dt = config.dt ?? 1 / 60;
  const useDefaults = Boolean(config.useEngineDefaults);
  const solver = new C.GSSolver();
  const world = new C.World({
    gravity: new C.Vec3(g[0], g[1], g[2]),
    solver,
    allowSleep: false,
  });
  world.broadphase = new C.SAPBroadphase(world);
  world.defaultContactMaterial.contactEquationStiffness = 1e7;
  world.defaultContactMaterial.contactEquationRelaxation = 3;

  let velocityIterations = 10;
  let outerSubsteps = 1;
  let allowSleeping = false;
  let linearDamping = useDefaults ? 0.01 : 0;
  let angularDamping = useDefaults ? 0.01 : 0;
  const frictionCombineRule: CombineRule =
    config.frictionCombineRule ?? (useDefaults ? "multiply" : "multiply");
  const restitutionCombineRule: CombineRule =
    config.restitutionCombineRule ?? (useDefaults ? "average" : "max");
  const differences: string[] = [];

  if (useDefaults) {
    solver.iterations = 10;
    world.allowSleep = false;
  } else {
    if (config.velocityIterations !== undefined) {
      velocityIterations = Math.max(1, Math.trunc(config.velocityIterations));
    }
    solver.iterations = velocityIterations;
    if (config.positionIterations !== undefined) {
      differences.push(
        `Cannon-es GSSolver uses Baumgarte SPOOK stabilization inside ${velocityIterations} velocity iterations rather than separate positionIterations (${config.positionIterations}).`,
      );
    }
    const reqSubsteps = config.substeps ?? config.velocitySubSteps;
    if (reqSubsteps !== undefined) {
      outerSubsteps = Math.max(1, Math.trunc(reqSubsteps));
    }
    if (config.allowSleeping !== undefined) {
      allowSleeping = config.allowSleeping;
    }
    world.allowSleep = allowSleeping;
    if (config.linearDamping !== undefined) {
      linearDamping = config.linearDamping;
    }
    if (config.angularDamping !== undefined) {
      angularDamping = config.angularDamping;
    }
    if (config.restitutionVelocityThreshold !== undefined) {
      differences.push(
        "Cannon-es does not expose a configurable restitutionVelocityThreshold parameter.",
      );
    }
  }

  const disclosed: DisclosedEngineSettings = {
    engineId: "cannon-es",
    engineVersion,
    actualMode: "st",
    threads: 1,
    dt,
    gravity: [g[0], g[1], g[2]],
    velocityIterations,
    positionIterations: null,
    substeps: outerSubsteps,
    allowSleeping,
    linearDamping,
    angularDamping,
    restitutionVelocityThreshold: null,
    frictionCombineRule: useDefaults
      ? "ContactMaterial (multiply default)"
      : `${frictionCombineRule} (ContactMaterial)`,
    restitutionCombineRule: useDefaults
      ? "ContactMaterial (average default)"
      : `${restitutionCombineRule} (ContactMaterial)`,
    hasKrb: false,
    collisionMarginOrSlop:
      "GSSolver SPOOK contactEquationStiffness=1e7, relaxation=3, SAPBroadphase",
    timingBoundary:
      outerSubsteps > 1
        ? `AdapterWorld.step() -> ${outerSubsteps}x Cannon-es World.step(dt/${outerSubsteps}) + Spring.applyForce() (zero render)`
        : "AdapterWorld.step() -> Cannon-es World.step(dt) + Spring.applyForce() (single fixed dt step, zero render)",
    differencesFromRequested: differences,
  };

  return new CannonEsAdapterWorld(
    C,
    world,
    capabilities,
    activeWorlds,
    disclosed,
    {
      dt,
      outerSubsteps,
      defaultAllowSleeping: allowSleeping,
      defaultLinearDamping: linearDamping,
      defaultAngularDamping: angularDamping,
      frictionCombineRule,
      restitutionCombineRule,
      useEngineDefaults: useDefaults,
    },
  );
}
